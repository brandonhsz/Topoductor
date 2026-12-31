import {
  Brain,
  FileText,
  Gauge,
  ListChecks,
  Megaphone,
  Puzzle,
  Settings,
  Sparkles,
  Zap,
  type LucideIcon
} from 'lucide-react-native'
import { useState } from 'react'
import { Animated as ScrollAnimated, View } from 'react-native'
import { ListGroup, ListRow } from '../../components/list/ListGroup'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useResponsiveLayout } from '../../layout/responsive-layout'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { homeSectionStylesSheet } from '../more/home-section-styles'
import { MobileHomeSectionHeading } from '../MobileHomeSectionHeading'
import { WhatsNewSheet } from '../../whats-new/WhatsNewSheet'
import type { HomeMoreSectionId, HomeTabId } from './home-tabs'
import { MobileHomeTabHeader, useMobileHomeTabTitle } from './MobileHomeTabHeader'

/** The desktop App Rail's other sections, as Settings-style rows; each opens in More's place. */
export function MobileHomeMoreTab(props: {
  bottomInset: number
  onOpenSection: (section: HomeMoreSectionId) => void
  /** Absent with no computer connected. */
  onOpenTasks?: () => void
  onOpenSettings: () => void
  onOpenTab: (tab: HomeTabId) => void
}) {
  const [whatsNewOpen, setWhatsNewOpen] = useState(false)
  const t = useMobileTranslation()
  const styles = useThemedStyles(homeSectionStylesSheet)
  const colors = useMobileColors()
  const { isWideLayout, contentMaxWidth } = useResponsiveLayout()
  const tabTitle = useMobileHomeTabTitle()
  const title = t('home.tabs.more', 'More')
  const row = (icon: LucideIcon, label: string, onPress: () => void, subtitle?: string) => {
    const Icon = icon
    return (
      <ListRow
        key={label}
        title={label}
        subtitle={subtitle}
        leading={<Icon size={20} color={colors.textSecondary} />}
        navigates
        onPress={onPress}
      />
    )
  }
  return (
    <>
      <MobileHomeTabHeader title={title} tabTitle={tabTitle} />
      <ScrollAnimated.ScrollView
        {...tabTitle.scrollProps}
        contentContainerStyle={[
          { paddingBottom: props.bottomInset },
          isWideLayout && { maxWidth: contentMaxWidth, width: '100%', alignSelf: 'center' }
        ]}
      >
        <View style={styles.content}>
          <MobileHomeSectionHeading title={t('home.more.work', 'Work')} first />
          <ListGroup>
            {[
              row(Zap, t('home.tabs.automations', 'Automations'), () =>
                props.onOpenSection('automations')
              ),
              ...(props.onOpenTasks
                ? [row(ListChecks, t('home.more.tasks', 'Tasks'), props.onOpenTasks)]
                : []),
              row(Gauge, t('home.tabs.usage', 'Usage'), () => props.onOpenSection('usage'))
            ]}
          </ListGroup>
          <MobileHomeSectionHeading title={t('home.more.knowledge', 'Knowledge')} first={false} />
          <ListGroup>
            {[
              row(Brain, t('home.more.brain', 'Second Brain'), () => props.onOpenSection('brain')),
              row(Sparkles, t('home.more.skills', 'Skills'), () => props.onOpenSection('skills')),
              row(Puzzle, t('home.more.plugins', 'Plugins'), () => props.onOpenSection('plugins')),
              row(FileText, t('home.more.artifacts', 'Artifacts'), () =>
                props.onOpenSection('artifacts')
              )
            ]}
          </ListGroup>
          <MobileHomeSectionHeading title={t('home.more.app', 'App')} first={false} />
          <ListGroup>
            {[
              row(Megaphone, t('whatsNew.title', 'What’s new'), () => setWhatsNewOpen(true)),
              row(Settings, t('common.settings', 'Settings'), props.onOpenSettings)
            ]}
          </ListGroup>
        </View>
      </ScrollAnimated.ScrollView>
      <WhatsNewSheet
        visible={whatsNewOpen}
        onClose={() => setWhatsNewOpen(false)}
        onOpenTab={props.onOpenTab}
      />
    </>
  )
}
