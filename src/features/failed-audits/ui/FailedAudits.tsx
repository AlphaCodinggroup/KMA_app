import React from 'react'
import { Alert, Text, View } from 'react-native'
import PrimaryButton from '@shared/ui/buttons/PrimaryButton'
import { useFailedAudits } from '../application/useFailedAudits'
import type { FailedAudit } from '../application/usecases'
import { styles } from './styles/failedAudits.styles'

const plural = (count: number) => (count === 1 ? 'audit' : 'audits')

function failedHeading(count: number): string {
  return `${count} ${plural(count)} could not be synced`
}

function deletedHeading(count: number): string {
  return `${count} ${plural(count)} deleted on the server`
}

const DELETED_BANNER_MESSAGE =
  "They no longer exist online, so they can't be synced. Remove them from this device to clear this notice."

/**
 * Confirmación antes de quitar del teléfono auditorías que ya no existen en el servidor: borra
 * respuestas y fotos locales, irreversible.
 */
function confirmRemove(count: number, onConfirm: () => void) {
  Alert.alert(
    count === 1 ? 'Remove audit from this device?' : `Remove ${count} audits from this device?`,
    `${count === 1 ? 'Its' : 'Their'} answers and photos will be deleted from this device. This can't be undone.`,
    [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: onConfirm },
    ],
  )
}

function splitItems(items: FailedAudit[]) {
  const deleted = items.filter(item => item.deletedOnServer)
  const retryable = items.filter(item => !item.deletedOnServer)
  return { deleted, retryable }
}

/**
 * Banner compacto (Selector / Facility): las fallidas reintentables (error + "Retry all") y, aparte,
 * las borradas en el servidor (informativo + "Remove from device"). No renderiza nada sin fallidas.
 */
export const FailedAuditsBanner: React.FC = () => {
  const { items, retrying, removing, retryAll, discardAllDeleted } = useFailedAudits()
  if (items.length === 0) return null

  // Retry y Remove no corren a la vez; cada botón muestra sólo su propio progreso
  const busy = retrying || removing
  const { deleted, retryable } = splitItems(items)

  return (
    <>
      {retryable.length > 0 && (
        <View style={styles.banner}>
          <Text style={styles.heading}>{failedHeading(retryable.length)}</Text>
          <Text style={styles.message}>{retryable[0]?.message}</Text>
          <PrimaryButton
            label={retrying ? 'Retrying...' : 'Retry all'}
            onPress={retryAll}
            disabled={busy}
            size="sm"
            fullWidth
            contentStyle={styles.button}
            accessibilityLabel="Retry all failed audits"
          />
        </View>
      )}
      {deleted.length > 0 && (
        <View style={[styles.banner, styles.infoBanner]} accessibilityRole="summary">
          <Text style={[styles.heading, styles.infoHeading]}>{deletedHeading(deleted.length)}</Text>
          <Text style={styles.message}>{DELETED_BANNER_MESSAGE}</Text>
          <PrimaryButton
            label={removing ? 'Removing...' : 'Remove from device'}
            variant="outline"
            onPress={() => confirmRemove(deleted.length, () => void discardAllDeleted())}
            disabled={busy}
            size="sm"
            fullWidth
            contentStyle={styles.button}
            accessibilityLabel={`Remove ${deleted.length} deleted ${plural(deleted.length)} from this device`}
          />
        </View>
      )}
    </>
  )
}

/**
 * Sección detallada (Profile): una tarjeta por auditoría. Las reintentables con "Retry"; las
 * borradas en el servidor en tono informativo con "Remove from device".
 */
export const FailedAuditsSection: React.FC = () => {
  const { items, retrying, removing, retry, discard } = useFailedAudits()
  if (items.length === 0) return null

  // Retry y Remove no corren a la vez; cada botón muestra sólo su propio progreso
  const busy = retrying || removing
  const { deleted, retryable } = splitItems(items)

  return (
    <View style={styles.section}>
      {retryable.length > 0 && (
        <>
          <Text style={styles.heading}>{failedHeading(retryable.length)}</Text>
          {retryable.map(item => (
            <View key={item.submissionId} style={styles.card}>
              <Text style={styles.title}>{item.title}</Text>
              <Text style={styles.message}>{item.message}</Text>
              <PrimaryButton
                label="Retry"
                onPress={() => retry(item.submissionId)}
                disabled={busy}
                size="sm"
                fullWidth
                contentStyle={styles.button}
                accessibilityLabel={`Retry ${item.title}`}
              />
            </View>
          ))}
        </>
      )}
      {deleted.length > 0 && (
        <>
          <Text
            style={[styles.heading, styles.infoHeading, retryable.length > 0 && styles.groupGap]}
          >
            {deletedHeading(deleted.length)}
          </Text>
          {deleted.map(item => (
            <View key={item.submissionId} style={[styles.card, styles.infoCard]}>
              <Text style={styles.title}>{item.title}</Text>
              <Text style={styles.message}>{item.message}</Text>
              <PrimaryButton
                label="Remove from device"
                variant="outline"
                onPress={() => confirmRemove(1, () => void discard(item.submissionId))}
                disabled={busy}
                size="sm"
                fullWidth
                contentStyle={styles.button}
                accessibilityLabel={`Remove ${item.title} from this device`}
              />
            </View>
          ))}
        </>
      )}
    </View>
  )
}
