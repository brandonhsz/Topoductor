import { Animated as ScrollAnimated, View } from 'react-native'
import { useMemo } from 'react'
import { ListGroup } from '../components/list/ListGroup'
import { ListRow } from '../components/list/ListRow'
import { RefreshControl } from '../components/list/RefreshControl'
import { useNow } from '../hooks/use-now'
import { intlLocaleFor } from '../i18n/ui-intl-locale'
import { useMobileTranslation, useMobileUiLocale } from '../i18n/use-mobile-translation'
import { homeSectionStylesSheet } from '../home/more/home-section-styles'
import { MobileHomeSectionHeading } from '../home/MobileHomeSectionHeading'
import { MobileHomeTabHeader, useMobileHomeTabTitle } from '../home/tabs/MobileHomeTabHeader'
import { useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { madrigueraTimeline, type MadrigueraEntry } from './madriguera-timeline'
import { madrigueraWhen } from './madriguera-words'
import type { MadrigueraReads } from './use-madriguera-reads'

const PHASES: readonly MadrigueraEntry['phase'][] = ['needsYou', 'working', 'planned', 'done']

/** Actividad: what waits on the owner, what is under way, what is planned and what it did this week. */
export function MadrigueraJournalPane(props: {
  reads: MadrigueraReads
  active: boolean
  bottomInset: number
  onOpenItem: (item: number) => void
}) {
  const t = useMobileTranslation()
  const sectionStyles = useThemedStyles(homeSectionStylesSheet)
  const colors = useMobileColors()
  const tabTitle = useMobileHomeTabTitle()
  const now = useNow(60_000, props.active)
  const intlLocale = intlLocaleFor(useMobileUiLocale())
  const { reads } = props
  const timeline = useMemo(
    () => madrigueraTimeline(reads.activity, reads.items, now),
    [reads.activity, reads.items, now]
  )
  const titles: Record<MadrigueraEntry['phase'], string> = {
    needsYou: t('madriguera.journal.needsYou', 'Waiting on you'),
    working: t('madriguera.journal.working', 'Under way'),
    planned: t('madriguera.journal.planned', 'Planned'),
    done: t('madriguera.journal.done', 'Done this week')
  }
  const line = (entry: MadrigueraEntry): string | undefined => {
    if (entry.failed) {
      return t('madriguera.journal.failed', 'Didn’t finish')
    }
    return entry.at ? madrigueraWhen(entry.at, t, intlLocale, now) : undefined
  }
  const shown = PHASES.filter((phase) => timeline.some((entry) => entry.phase === phase))
  return (
    <>
      <MobileHomeTabHeader title={t('madriguera.tabs.journal', 'Activity')} tabTitle={tabTitle} />
      <ScrollAnimated.ScrollView
        {...tabTitle.scrollProps}
        contentContainerStyle={{ paddingBottom: props.bottomInset }}
        refreshControl={
          <RefreshControl
            refreshing={false}
            onRefresh={reads.refresh}
            tintColor={colors.textSecondary}
            colors={[colors.textSecondary]}
          />
        }
      >
        <View style={sectionStyles.content}>
          {shown.length === 0 ? (
            <>
              <MobileHomeSectionHeading title={titles.done} first />
              <ListGroup>
                <ListRow
                  key="empty"
                  title={
                    reads.activity === null
                      ? t('madriguera.journal.loading', 'Reading what Madriguera did…')
                      : t(
                          'madriguera.journal.empty',
                          'Nothing yet. Its first brief comes tomorrow morning.'
                        )
                  }
                  emphasis="content"
                />
              </ListGroup>
            </>
          ) : (
            shown.map((phase, index) => {
              const entries = timeline.filter((entry) => entry.phase === phase)
              return (
                <View key={phase}>
                  <MobileHomeSectionHeading
                    title={titles[phase]}
                    count={phase === 'done' ? undefined : entries.length}
                    first={index === 0}
                  />
                  <ListGroup>
                    {entries.map((entry) => {
                      const { item } = entry
                      return (
                        <ListRow
                          key={entry.key}
                          title={entry.title}
                          subtitle={line(entry)}
                          subtitleColor={
                            entry.failed
                              ? colors.statusRed
                              : phase === 'needsYou'
                                ? colors.agentQuestionText
                                : undefined
                          }
                          emphasis="content"
                          navigates={item !== undefined}
                          {...(item === undefined ? {} : { onPress: () => props.onOpenItem(item) })}
                        />
                      )
                    })}
                  </ListGroup>
                </View>
              )
            })
          )}
        </View>
      </ScrollAnimated.ScrollView>
    </>
  )
}
