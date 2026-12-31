import { MessageCircle } from 'lucide-react-native'
import { useMemo } from 'react'
import { Animated as ScrollAnimated, Pressable, Text, View } from 'react-native'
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
import { MadrigueraAwayBanner, MadrigueraHostLine, madrigueraStyles } from './MadrigueraParts'
import type { MadrigueraRow } from './madriguera-assistant'
import { madrigueraTimeline } from './madriguera-timeline'
import { madrigueraGreeting, madrigueraWhen } from './madriguera-words'
import type { MadrigueraReads } from './use-madriguera-reads'

const UP_NEXT_LIMIT = 3

/** Hoy: the greeting, the newest from Madriguera, what needs the owner's ok, and what comes next. */
export function MadrigueraTodayPane(props: {
  row: MadrigueraRow
  reads: MadrigueraReads
  /** Its computer answers. */
  live: boolean
  active: boolean
  bottomInset: number
  onOpenChat: () => void
  onOpenItem: (item: number) => void
}) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(madrigueraStyles)
  const sectionStyles = useThemedStyles(homeSectionStylesSheet)
  const colors = useMobileColors()
  const tabTitle = useMobileHomeTabTitle()
  const now = useNow(60_000, props.active)
  const intlLocale = intlLocaleFor(useMobileUiLocale())
  const { row, reads } = props
  const timeline = useMemo(
    () => madrigueraTimeline(reads.activity, reads.items, now),
    [reads.activity, reads.items, now]
  )
  const needsYou = (reads.items ?? []).filter((item) => item.status === 'needs_you')
  const upNext = timeline.filter((entry) => entry.phase === 'planned').slice(0, UP_NEXT_LIMIT)
  const lastCheck = timeline.find((entry) => entry.phase === 'done' && entry.item === undefined)
  const when = (at: number) => madrigueraWhen(at, t, intlLocale, now)
  const hostText = props.live
    ? lastCheck?.at
      ? t('madriguera.today.onHostChecked', 'On {{host}} · checked {{when}}', {
          host: row.hostLabel,
          when: when(lastCheck.at)
        })
      : t('madriguera.today.onHost', 'On {{host}}', { host: row.hostLabel })
    : t('madriguera.today.hostAway', '{{host}} isn’t answering', { host: row.hostLabel })
  return (
    <>
      <MobileHomeTabHeader title={madrigueraGreeting(t, now)} tabTitle={tabTitle} />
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
          <MadrigueraHostLine text={hostText} live={props.live} />
          {props.live ? null : (
            <MadrigueraAwayBanner
              title={t('madriguera.away.title', 'Madriguera is paused')}
              line={t(
                'madriguera.away.line',
                'It runs on {{host}}, so it can’t check anything until that computer is back. This is what it knew last.',
                { host: row.hostLabel }
              )}
            />
          )}
          <MobileHomeSectionHeading title={t('madriguera.today.latest', 'Latest')} first />
          <ListGroup>
            <ListRow
              key="latest"
              title={row.preview || t('madriguera.today.noMessages', 'Nothing new yet')}
              titleLines={4}
              subtitle={row.age ?? undefined}
              emphasis="content"
              navigates
              onPress={props.onOpenChat}
            />
          </ListGroup>
          <MobileHomeSectionHeading
            title={t('madriguera.today.needsYou', 'Needs your ok')}
            count={needsYou.length}
            first={false}
          />
          <ListGroup>
            {needsYou.length === 0 ? (
              <ListRow
                key="none"
                title={t('madriguera.today.nothingWaits', 'Nothing is waiting on you')}
                emphasis="content"
              />
            ) : (
              needsYou.map((item) => (
                <ListRow
                  key={item.uid}
                  title={item.title}
                  subtitle={item.question?.gist ?? item.question?.text}
                  subtitleColor={colors.agentQuestionText}
                  emphasis="content"
                  navigates
                  onPress={() => props.onOpenItem(item.number)}
                />
              ))
            )}
          </ListGroup>
          {upNext.length > 0 ? (
            <>
              <MobileHomeSectionHeading
                title={t('madriguera.today.upNext', 'Up next')}
                first={false}
              />
              <ListGroup>
                {upNext.map((entry) => (
                  <ListRow
                    key={entry.key}
                    title={entry.title}
                    value={entry.at ? when(entry.at) : undefined}
                    emphasis="content"
                  />
                ))}
              </ListGroup>
            </>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('madriguera.today.ask', 'Ask Madriguera…')}
            onPress={props.onOpenChat}
            style={styles.ask}
          >
            <Text style={styles.askText}>{t('madriguera.today.ask', 'Ask Madriguera…')}</Text>
            <MessageCircle size={20} color={colors.accent} />
          </Pressable>
        </View>
      </ScrollAnimated.ScrollView>
    </>
  )
}
