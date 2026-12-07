import type { SubmissionSnapshot } from '@entities/submission/ports'
import {
  AUDIT_DELETED_ERROR,
  AUDIT_STATUS_DELETED,
  isAuditDeleted,
} from '@entities/audit/lib/status'
import { sqliteSubmissionRepo } from '@core/repos/sqliteSubmissionRepo'
import { sqliteOutboxRepo } from '@core/repos/sqliteOutboxRepo'
import { notifyFailedAuditsChanged } from './failedAuditsSignal'

/** Mensaje informativo (no de error) de una auditoría borrada en el servidor. */
export const DELETED_ON_SERVER_MESSAGE =
  'This audit was deleted on the server, so it can no longer be synced. You can remove it from this device.'

/**
 * Deja la submission como borrada en el servidor: `failed` con `audit_deleted` (sin Retry, sólo
 * quitar del teléfono), `server_status = deleted` y sus items del outbox fuera de la cola.
 * Idempotente. Orden: primero `last_error` (con eso la lista ya la muestra como borrada), después
 * `server_status`; si la app muere en el medio, cualquiera de los dos alcanza para reconocerla.
 */
export async function markAuditDeletedOnServer(submissionId: string): Promise<void> {
  await sqliteSubmissionRepo.markStatus(
    submissionId,
    'failed',
    JSON.stringify({ status: 400, error: AUDIT_DELETED_ERROR, message: DELETED_ON_SERVER_MESSAGE }),
  )
  await sqliteSubmissionRepo.markServerStatus(submissionId, AUDIT_STATUS_DELETED)
  await sqliteOutboxRepo.markFailedBySubmissionId(submissionId, AUDIT_DELETED_ERROR)
  notifyFailedAuditsChanged()
}

/**
 * Guarda de los handlers del outbox: si la auditoría está borrada en el servidor devuelve true (el
 * item se descarta) y, si la fila había vuelto a la cola (Retry / Finish concurrente, crash a mitad
 * de camino), la devuelve a `failed` para que siga visible con "Remove from device".
 */
export async function guardDeletedOnServer(snapshot: SubmissionSnapshot): Promise<boolean> {
  if (!isAuditDeleted(snapshot.serverStatus)) return false
  if (snapshot.status !== 'failed') await markAuditDeletedOnServer(snapshot.id)
  return true
}
