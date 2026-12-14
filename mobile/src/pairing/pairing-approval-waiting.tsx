import { ActivityIndicator, Text, View, type StyleProp, type TextStyle } from 'react-native'
import { PairingProgress } from './pairing-visuals'
import { pairingApprovalCodeOf } from './pairing-approval-wait'
import { spacing, typography } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { useMobileTranslation } from '../i18n/use-mobile-translation'

/** Pairing progress, or the approval code while the desktop holds this phone. */
export function PairingProgressOrApproval(props: {
  logs: readonly { message: string; detail?: string }[]
  succeeded: boolean
  connectingLabel: string
  labelStyle: StyleProp<TextStyle>
}) {
  const approvalCode = props.succeeded ? null : pairingApprovalCodeOf(props.logs)
  return approvalCode ? (
    <PairingApprovalWaiting approvalCode={approvalCode} />
  ) : (
    <PairingProgress
      succeeded={props.succeeded}
      connectingLabel={props.connectingLabel}
      labelStyle={props.labelStyle}
    />
  )
}

/** The desktop holds this phone until someone there approves it; pairing resumes by itself. */
export function PairingApprovalWaiting({ approvalCode }: { approvalCode: string }) {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  return (
    <View style={styles.container} accessibilityLiveRegion="polite">
      <ActivityIndicator size="large" color={colors.textSecondary} />
      <Text style={styles.title}>{t('app.pairApproval.title', 'Waiting for approval')}</Text>
      <Text style={styles.description}>
        {t(
          'app.pairApproval.description',
          'Your desktop requires approval for new devices. Approve this phone there and check that it shows this code:'
        )}
      </Text>
      <Text style={styles.code} selectable>
        {approvalCode}
      </Text>
      <Text style={styles.hint}>
        {t(
          'app.pairApproval.hint',
          'Pairing continues once approved. The request expires after 10 minutes.'
        )}
      </Text>
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  container: {
    alignItems: 'center',
    gap: spacing.sm
  },
  title: {
    fontSize: typography.titleSize,
    fontWeight: '600',
    color: colors.textPrimary,
    marginTop: spacing.md,
    textAlign: 'center'
  },
  description: {
    fontSize: typography.bodySize,
    color: colors.textSecondary,
    lineHeight: 20,
    textAlign: 'center',
    maxWidth: 360
  },
  code: {
    fontFamily: typography.monoFamily,
    fontSize: 28,
    fontWeight: '700',
    letterSpacing: 2,
    color: colors.textPrimary,
    marginVertical: spacing.sm
  },
  hint: {
    fontSize: typography.metaSize,
    color: colors.textSecondary,
    textAlign: 'center',
    maxWidth: 360
  }
}))
