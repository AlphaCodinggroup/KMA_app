import { sqliteSubmissionRepo } from '@core/repos/sqliteSubmissionRepo'
import { sqliteOutboxRepo } from '@core/repos/sqliteOutboxRepo'
import { getCurrentUserId } from '@shared/session/session'
import { triggerOutboxSync } from '@processes/sync/outboxTrigger'
import { notifyFailedAuditsChanged } from '@processes/sync/failedAuditsSignal'
import { sqlitePhotoUploadRepo } from '@core/repos/sqlitePhotoUploadRepo'
import { AUDIT_DELETED_ERROR, isAuditDeleted } from '@entities/audit/lib/status'
import {
  DELETED_ON_SERVER_MESSAGE,
  guardDeletedOnServer,
  markAuditDeletedOnServer,
} from '@processes/sync/auditDeletedOnServer'
import { request } from '@core/http/http'
import { isOnlineOnce } from '@shared/lib/network'
import { discardPhotoGroup } from '@features/camera'

export type FailedAudit = {
  submissionId: string
  title: string
  /** Mensaje legible para el auditor (`message` del backend o texto de respaldo). */
  message: string
  /** Borrada en el servidor: no se puede reintentar, sólo descartar. */
  deletedOnServer: boolean
}

const FALLBACK_MESSAGE = 'The audit could not be sent.'

/** Submissions ya consultadas en esta sesión con respuesta definitiva (no se repite el GET). */
const checked = new Set<string>()

/** `last_error` se guarda como JSON `{ status, error, message }`; tolera texto plano. */
function parseLastError(lastError: string | undefined): {
  message: string
  code: string | null
  status: number | null
} {
  if (!lastError) return { message: FALLBACK_MESSAGE, code: null, status: null }
  try {
    const parsed = JSON.parse(lastError) as { message?: unknown; error?: unknown; status?: unknown }
    const code = typeof parsed?.error === 'string' ? parsed.error : null
    const status = typeof parsed?.status === 'number' ? parsed.status : null
    if (typeof parsed?.message === 'string' && parsed.message.length > 0) {
      return { message: parsed.message, code, status }
    }
    return { message: FALLBACK_MESSAGE, code, status }
  } catch {
    // no era JSON: se muestra tal cual
  }
  return { message: lastError, code: null, status: null }
}

/** Errores del GET que vale la pena volver a intentar en el próximo refresh (red / 5xx / auth / 429). */
function isTransientGetError(status: number | undefined): boolean {
  return (
    status === undefined ||
    status >= 500 ||
    status === 401 ||
    status === 403 ||
    status === 408 ||
    status === 429
  )
}

/**
 * Fallidas con 400 en el PATCH ("Audit cannot be edited in its current status") guardadas antes de
 * que el sync distinguiera el motivo: se consulta `GET /audits/{id}` y, si llega 200 con
 * `status: deleted`, se marcan como borradas en el servidor (sin Retry, sólo quitar del teléfono).
 * Best-effort: sin red o con error del GET quedan como están. Un 404 u otro 4xx no se interpreta
 * (no es el contrato acordado con BE): queda como fallida reintentable y no se vuelve a consultar.
 */
async function reconcileDeletedOnServer(): Promise<void> {
  const userId = getCurrentUserId()
  if (!userId) return
  const rows = await sqliteSubmissionRepo.listFailedSummaries(userId)
  const candidates = rows.filter(row => {
    if (row.pipeline !== 'v2' || !row.auditId) return false
    if (checked.has(row.id) || isAuditDeleted(row.serverStatus ?? undefined)) return false
    const { code, status } = parseLastError(row.lastError ?? undefined)
    return status === 400 && code !== AUDIT_DELETED_ERROR
  })
  if (candidates.length === 0 || !(await isOnlineOnce())) return

  for (const row of candidates) {
    try {
      const res = await request<{ status?: unknown } | undefined>({
        method: 'GET',
        url: `/audits/${encodeURIComponent(row.auditId as string)}`,
      })
      checked.add(row.id)
      if (isAuditDeleted(typeof res?.status === 'string' ? res.status : undefined)) {
        await markAuditDeletedOnServer(row.id)
      }
    } catch (err) {
      if (!isTransientGetError(extractHttpStatus(err))) checked.add(row.id)
      if (__DEV__) console.warn('[failedAudits] GET /audits/{id} falló', row.auditId, err)
    }
  }
}

/** Una sola verificación a la vez, aunque haya varios refresh (focus de pantallas, señal global). */
let reconcileInflight: Promise<void> | null = null

function reconcileOnce(): Promise<void> {
  if (!reconcileInflight) {
    reconcileInflight = reconcileDeletedOnServer()
      .catch(err => {
        if (__DEV__) console.warn('[failedAudits] reconcile falló', err)
      })
      .finally(() => {
        reconcileInflight = null
      })
  }
  return reconcileInflight
}

function extractHttpStatus(err: unknown): number | undefined {
  return (err as { response?: { status?: number } })?.response?.status
}

export async function listFailedAudits(): Promise<FailedAudit[]> {
  const userId = getCurrentUserId()
  if (!userId) return []
  const rows = await sqliteSubmissionRepo.listFailedSummaries(userId)
  return rows.map(row => {
    const { message, code } = parseLastError(row.lastError ?? undefined)
    const deletedOnServer =
      code === AUDIT_DELETED_ERROR || isAuditDeleted(row.serverStatus ?? undefined)
    return {
      submissionId: row.id,
      title: row.title,
      message: deletedOnServer ? DELETED_ON_SERVER_MESSAGE : message,
      deletedOnServer,
    }
  })
}

/**
 * Lista las fallidas y, en segundo plano, verifica contra el backend las que pueden estar borradas
 * en el servidor. Si alguna cambia, avisa por la señal global para refrescar la UI.
 */
export async function listFailedAuditsAndReconcile(): Promise<FailedAudit[]> {
  const items = await listFailedAudits()
  // Cada auditoría marcada como borrada avisa por la señal global y la UI se refresca
  void reconcileOnce()
  return items
}

/** Quita del teléfono todas las auditorías borradas en el servidor. */
export async function discardDeletedOnServer(submissionIds: string[]): Promise<void> {
  for (const id of submissionIds) {
    await discardFailedAudit(id)
  }
}

/**
 * Descarta del teléfono una auditoría fallida (la que fue borrada en el servidor): items del
 * outbox, fotos locales y la submission. No toca nada en el backend. Irreversible.
 */
export async function discardFailedAudit(submissionId: string): Promise<void> {
  await sqliteOutboxRepo.deleteBySubmissionId(submissionId)
  await sqlitePhotoUploadRepo.deleteBySubmission(submissionId).catch(() => undefined)
  await discardPhotoGroup(submissionId)
  await sqliteSubmissionRepo.delete(submissionId)
  notifyFailedAuditsChanged()
}

/** Vuelve a encolar una auditoría fallida y dispara el sync. */
export async function retryFailedAudit(submissionId: string): Promise<void> {
  // Borrada en el servidor (p. ej. la marcó el reconcile mientras se apretaba Retry): no se reencola
  const snapshot = await sqliteSubmissionRepo.getById(submissionId)
  if (snapshot && (await guardDeletedOnServer(snapshot))) {
    notifyFailedAuditsChanged()
    return
  }
  // Re-arma todos los items de la submission (create / delta / submit o AUDIT_SUBMISSION)
  const requeued = await sqliteOutboxRepo.requeueBySubmissionId(submissionId)
  const syncState = await sqliteSubmissionRepo.getSyncState(submissionId)
  const isV2 = syncState?.pipeline === 'v2'

  if (!requeued && !isV2) {
    // Sin fila en outbox (no debería pasar): se crea una nueva.
    await sqliteOutboxRepo.enqueue({
      endpoint: 'AUDIT_SUBMISSION',
      method: 'USECASE',
      payload: { submissionId },
    })
  }

  // Una V2 que falló antes de darle "Finish" sigue siendo un borrador en edición
  const finished = !isV2 || (await sqliteOutboxRepo.hasSubmissionItem(submissionId, 'AUDIT_SUBMIT'))
  await sqliteSubmissionRepo.markStatus(submissionId, finished ? 'queued' : 'draft')
  notifyFailedAuditsChanged()
  triggerOutboxSync()
}
