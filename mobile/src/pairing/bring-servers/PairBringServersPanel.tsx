import { ScrollView, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { CircleCheck, Server } from 'lucide-react-native'
import { MobileStateView } from '../../components/feedback/MobileStateView'
import { SheetPrimaryButton } from '../../components/sheets/SheetPrimaryButton'
import { SheetSecondaryButton } from '../../components/sheets/SheetSecondaryButton'
import type { Translate } from '../../i18n/mobile-i18n'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { radii, spacing, typography } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import type { BringServerResult } from './bring-desktop-servers'
import type { ServerToBring } from './desktop-servers-to-bring'
import type { PairBringServersState } from './use-pair-bring-servers'

function offerTitle(desktop: string, servers: readonly ServerToBring[], t: Translate): string {
  const server = servers[0]?.label ?? ''
  return servers.length === 1
    ? t('pairing.bringServers.offerOne', '{{desktop}} is also connected to {{server}}. Add it?', {
        desktop,
        server
      })
    : t(
        'pairing.bringServers.offerMany',
        '{{desktop}} is also connected to {{server}} and {{count}} more. Add them?',
        { desktop, server, count: servers.length - 1 }
      )
}

function resultLine(result: BringServerResult, desktop: string, t: Translate): string {
  return result.kind === 'paired'
    ? t('pairing.bringServers.added', 'Added to this phone')
    : t('pairing.bringServers.throughDesktop', 'Stays reachable through {{desktop}}', { desktop })
}

/** Pair-confirm's last step after pairing a desktop: its other servers, offered once and paired on one yes. */
export function PairBringServersPanel(props: {
  state: Exclude<PairBringServersState, { phase: 'idle' }>
  onAccept: () => void
  onDone: () => void
}) {
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const insets = useSafeAreaInsets()
  const { state } = props
  const footPadding = { paddingBottom: Math.max(insets.bottom, spacing.lg) }

  if (state.phase === 'pairing') {
    const server = state.servers[state.at]?.label ?? ''
    return (
      <MobileStateView
        loading
        title={t('pairing.bringServers.adding', 'Adding {{server}}…', { server })}
        message={t('pairing.bringServers.progress', '{{at}} of {{count}}', {
          at: state.at + 1,
          count: state.servers.length
        })}
        bottomInset={insets.bottom}
      />
    )
  }

  if (state.phase === 'offer') {
    return (
      <>
        <MobileStateView
          icon={Server}
          title={offerTitle(state.desktopName, state.servers, t)}
          message={
            state.servers.length === 1
              ? t(
                  'pairing.bringServers.offerMessageOne',
                  'This phone will reach it directly, even while {{desktop}} sleeps.',
                  { desktop: state.desktopName }
                )
              : t(
                  'pairing.bringServers.offerMessage',
                  'This phone will reach them directly, even while {{desktop}} sleeps.',
                  { desktop: state.desktopName }
                )
          }
        >
          <View style={styles.card}>
            {state.servers.map((server, at) => (
              <Text
                key={server.hostId}
                style={[styles.row, at > 0 ? styles.rowSeparated : null]}
                numberOfLines={1}
              >
                {server.label}
              </Text>
            ))}
          </View>
        </MobileStateView>
        <View style={[styles.foot, footPadding]}>
          <SheetPrimaryButton
            label={
              state.servers.length === 1
                ? t('pairing.bringServers.addOne', 'Add it')
                : t('pairing.bringServers.addAll', 'Add them')
            }
            onPress={props.onAccept}
          />
          <SheetSecondaryButton
            label={t('pairing.bringServers.notNow', 'Not now')}
            onPress={props.onDone}
          />
        </View>
      </>
    )
  }

  const allAdded = state.results.every((result) => result.kind === 'paired')
  return (
    <>
      <ScrollView contentContainerStyle={styles.scrollFill}>
        <MobileStateView
          icon={allAdded ? CircleCheck : Server}
          title={
            allAdded
              ? t('pairing.bringServers.allAdded', 'Added to this phone')
              : t('pairing.bringServers.someRelayed', 'Some stay reachable through {{desktop}}', {
                  desktop: state.desktopName
                })
          }
        >
          <View style={styles.card}>
            {state.results.map((result, at) => (
              <View
                key={result.server.hostId}
                style={[styles.resultRow, at > 0 ? styles.rowSeparated : null]}
              >
                <Text style={styles.resultName} numberOfLines={1}>
                  {result.server.label}
                </Text>
                <Text style={styles.resultDetail}>{resultLine(result, state.desktopName, t)}</Text>
                {result.kind === 'relayed' && result.reason ? (
                  <Text style={styles.resultDetail}>{result.reason}</Text>
                ) : null}
              </View>
            ))}
          </View>
        </MobileStateView>
      </ScrollView>
      <View style={[styles.foot, footPadding]}>
        <SheetPrimaryButton label={t('common.continue', 'Continue')} onPress={props.onDone} />
      </View>
    </>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  scrollFill: { flexGrow: 1 },
  foot: { gap: spacing.sm, paddingHorizontal: spacing.lg },
  card: {
    backgroundColor: colors.bgPanel,
    borderColor: colors.borderSubtle,
    borderRadius: radii.control,
    borderWidth: 1,
    overflow: 'hidden'
  },
  row: {
    color: colors.textPrimary,
    fontSize: typography.bodySize,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm
  },
  rowSeparated: { borderTopColor: colors.separator, borderTopWidth: 1 },
  resultRow: { gap: spacing.xxs, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  resultName: { color: colors.textPrimary, fontSize: typography.bodySize },
  resultDetail: { color: colors.textSecondary, fontSize: typography.metaSize }
}))
