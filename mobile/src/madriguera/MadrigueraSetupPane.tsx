import { Animated as ScrollAnimated, Text, View } from 'react-native'
import type { NewBotComputer } from '../bots/create/new-bot-computers'
import { ListRow } from '../components/list/ListRow'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { homeSectionStylesSheet } from '../home/more/home-section-styles'
import { MobileHomeTabHeader, useMobileHomeTabTitle } from '../home/tabs/MobileHomeTabHeader'
import { SettingsSection } from '../settings/settings-screen-frame'
import { useThemedStyles } from '../theme/themed-styles'
import { madrigueraStyles } from './MadrigueraParts'

/** No Madriguera yet: what it is, and the computers it can live on. */
export function MadrigueraSetupPane(props: {
  computers: readonly NewBotComputer[]
  bottomInset: number
  onPick: (computerId: string) => void
  onPairDesktop: () => void
}) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(madrigueraStyles)
  const sectionStyles = useThemedStyles(homeSectionStylesSheet)
  const tabTitle = useMobileHomeTabTitle()
  return (
    <>
      <MobileHomeTabHeader
        title={t('madriguera.mode.madriguera', 'Madriguera')}
        tabTitle={tabTitle}
      />
      <ScrollAnimated.ScrollView
        {...tabTitle.scrollProps}
        contentContainerStyle={{ paddingBottom: props.bottomInset }}
      >
        <View style={sectionStyles.content}>
          <Text style={styles.lead}>
            {t(
              'madriguera.setup.lead',
              'Your personal assistant. Every morning it writes you a brief of your day, checks your inbox and calendar every two hours, and writes only when something needs you. It drafts on its own and asks before it sends or books anything.'
            )}
          </Text>
          <SettingsSection
            first
            title={t('madriguera.setup.where', 'Which computer should it live on?')}
            footer={t(
              'madriguera.setup.whereNote',
              'It runs there, not in the cloud: pick one that stays on. You’ll connect Google in its first chat.'
            )}
          >
            {props.computers.length === 0 ? (
              <ListRow
                key="pair"
                title={t('madriguera.setup.pair', 'Connect a computer')}
                accent
                onPress={props.onPairDesktop}
              />
            ) : (
              props.computers.map((computer) => (
                <ListRow
                  key={computer.id}
                  title={computer.label}
                  subtitle={computer.refusal}
                  disabled={computer.refusal !== undefined}
                  navigates
                  onPress={() => props.onPick(computer.id)}
                />
              ))
            )}
          </SettingsSection>
        </View>
      </ScrollAnimated.ScrollView>
    </>
  )
}
