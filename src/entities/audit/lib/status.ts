/** Estados del backend (RFC Auditorías V2). */
export const AUDIT_STATUS_IN_PROGRESS = 'audit_in_progress'
export const AUDIT_STATUS_PENDING_REVIEW = 'draft_report_pending_review'
export const AUDIT_STATUS_IN_REVIEW = 'draft_report_in_review'
export const AUDIT_STATUS_COMPLETED = 'completed'
export const AUDIT_STATUS_SENT_TO_CLIENT = 'final_report_sent_to_client'
/** Borrada en el servidor (p. ej. desde la web): llega en el 200 de `GET /audits/{id}`. */
export const AUDIT_STATUS_DELETED = 'deleted'
/** Código de `last_error` de una submission cuya auditoría fue borrada en el servidor. */
export const AUDIT_DELETED_ERROR = 'audit_deleted'

/**
 * Estados posteriores al review técnico: el backend ya no admite PATCH (400). `completed` y
 * `final_report_sent_to_client` son estados distintos del backend, pero para mobile son lo mismo.
 * El resto de los estados del backend no afecta a mobile.
 */
const UNDER_REVIEW_STATUSES: ReadonlySet<string> = new Set([
  AUDIT_STATUS_IN_REVIEW,
  AUDIT_STATUS_COMPLETED,
  AUDIT_STATUS_SENT_TO_CLIENT,
])

/**
 * El backend admite PUT/PATCH sólo en estos estados; después del review técnico responde 400.
 * `audit_in_progress` es un borrador de este mismo teléfono (se retoma desde "Resume draft").
 */
export const isAuditEditable = (status: string): boolean => status === AUDIT_STATUS_PENDING_REVIEW

/** Borradores en curso: no son "completados" y viven en `submissions`, no en la cache de audits. */
export const isAuditInProgress = (status: string): boolean => status === AUDIT_STATUS_IN_PROGRESS

/**
 * Un revisor ya tomó la auditoría (o se cerró). Lista explícita: un estado desconocido (p. ej.
 * `deleted`) no cuenta como revisión.
 */
export const isAuditUnderReview = (status: string): boolean => UNDER_REVIEW_STATUSES.has(status)

/** La auditoría fue borrada en el servidor: nada de lo local se puede enviar. */
export const isAuditDeleted = (status: string | undefined): boolean =>
  status === AUDIT_STATUS_DELETED
