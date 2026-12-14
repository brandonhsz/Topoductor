import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Brain } from 'lucide-react-native'
import { useState } from 'react'
import { Alert, Pressable, Text, View } from 'react-native'
import { MobileSearchField } from '../../components/controls/MobileSearchField'
import { MobileStateView } from '../../components/feedback/MobileStateView'
import { ListGroup, ListRow } from '../../components/list/ListGroup'
import { useNow } from '../../hooks/use-now'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { triggerError, triggerSuccess } from '../../platform/haptics/haptics'
import { pressedStyle } from '../../theme/mobile-theme'
import { useThemedStyles } from '../../theme/themed-styles'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { formatTimeAgo } from '../../worktree/agent-lineage/agent-row-display'
import {
  brainInboxDecide,
  brainInboxRead,
  brainPageForget,
  brainPagesRead,
  brainPageVerify,
  brainSearchMissesRead,
  type PhoneBrainPage,
  type PhoneBrainProposal
} from '../../brain/brain-operations'
import { MobileHomeSectionHeading } from '../MobileHomeSectionHeading'
import { HomeHostSection, HomeSectionReadError, type HomeHostSectionHosts } from './HomeHostSection'
import { homeSectionStylesSheet } from './home-section-styles'

const PAGE_LIMIT = 50
const MISS_LIMIT = 5
const BODY_PREVIEW_CHARS = 280

/** The desktop Second Brain: proposals waiting on you, the pages, and searches that found nothing. */
export function HomeBrainSection(
  props: HomeHostSectionHosts & { bottomInset: number; active: boolean }
) {
  const t = useMobileTranslation()
  const queryClient = useQueryClient()
  return (
    <HomeHostSection
      {...props}
      title={t('home.more.brain', 'Second Brain')}
      icon={Brain}
      pickerTitle={t('home.more.brainFor', 'Show the brain of')}
      onRefresh={() => queryClient.refetchQueries({ queryKey: ['home-brain'] })}
    >
      {(host) => (
        <BrainBody key={host.id} hostId={host.id} client={host.client} active={props.active} />
      )}
    </HomeHostSection>
  )
}

function BrainBody(props: { hostId: string; client: RpcClient; active: boolean }) {
  const t = useMobileTranslation()
  const [query, setQuery] = useState('')
  const [openedId, setOpenedId] = useState<string | null>(null)
  const inbox = useQuery({
    queryKey: ['home-brain', props.hostId, 'inbox'],
    queryFn: async () => brainInboxRead.interpret(await brainInboxRead.request(props.client, {})),
    refetchInterval: props.active ? 30_000 : false,
    retry: false
  })
  const pages = useQuery({
    queryKey: ['home-brain', props.hostId, 'pages'],
    queryFn: async () => brainPagesRead.interpret(await brainPagesRead.request(props.client, {})),
    retry: false
  })
  const misses = useQuery({
    queryKey: ['home-brain', props.hostId, 'misses'],
    queryFn: async () =>
      brainSearchMissesRead.interpret(
        await brainSearchMissesRead.request(props.client, { limit: MISS_LIMIT })
      ),
    retry: false
  })
  const error = inbox.error ?? pages.error
  if (error) {
    return (
      <HomeSectionReadError
        icon={Brain}
        error={error}
        onRetry={() => {
          void inbox.refetch()
          void pages.refetch()
        }}
      />
    )
  }
  if (!inbox.data || !pages.data) {
    return <MobileStateView loading title={t('home.more.brainLoading', 'Loading the brain…')} />
  }
  const pending = inbox.data.filter((proposal) => proposal.status === 'pending')
  const needle = query.trim().toLowerCase()
  const shown = pages.data
    .filter(
      (page) =>
        needle === '' ||
        page.title.toLowerCase().includes(needle) ||
        page.tags.some((tag) => tag.toLowerCase().includes(needle)) ||
        page.body.toLowerCase().includes(needle)
    )
    .toSorted((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, PAGE_LIMIT)
  const refetchAll = () => {
    void inbox.refetch()
    void pages.refetch()
  }
  return (
    <>
      {pending.length > 0 ? (
        <>
          <MobileHomeSectionHeading
            title={t('home.more.brainWaiting', 'Waiting on you')}
            count={pending.length}
            first
          />
          {pending.map((proposal) => (
            <ProposalCard
              key={proposal.id}
              proposal={proposal}
              client={props.client}
              onDecided={refetchAll}
            />
          ))}
        </>
      ) : null}
      <MobileHomeSectionHeading
        title={t('home.more.brainPages', 'Pages')}
        count={pages.data.length}
        first={pending.length === 0}
      />
      <MobileSearchField
        value={query}
        onChangeText={setQuery}
        placeholder={t('home.more.brainSearch', 'Search pages')}
        showClear={query !== ''}
        onClear={() => setQuery('')}
        clearAccessibilityLabel={t('common.clear', 'Clear')}
      />
      {shown.length === 0 ? (
        <MobileStateView
          icon={Brain}
          title={
            needle === ''
              ? t('home.more.brainEmpty', 'Nothing remembered yet')
              : t('home.more.brainNoMatch', 'No page matches')
          }
        />
      ) : (
        <ListGroup>
          {shown.map((page) => (
            <BrainPageRow
              key={page.id}
              page={page}
              open={openedId === page.id}
              client={props.client}
              onToggle={() => setOpenedId((id) => (id === page.id ? null : page.id))}
              onChanged={refetchAll}
            />
          ))}
        </ListGroup>
      )}
      {misses.data && misses.data.length > 0 ? (
        <>
          <MobileHomeSectionHeading
            title={t('home.more.brainMisses', 'Searches with no result')}
            first={false}
          />
          <ListGroup>
            {misses.data.map((miss) => (
              <ListRow key={`${miss.query}:${miss.at}`} title={miss.query} />
            ))}
          </ListGroup>
        </>
      ) : null}
    </>
  )
}

function ProposalCard(props: {
  proposal: PhoneBrainProposal
  client: RpcClient
  onDecided: () => void
}) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(homeSectionStylesSheet)
  const [busy, setBusy] = useState(false)
  const { proposal } = props
  const decide = (decision: 'approve' | 'reject') => {
    setBusy(true)
    void brainInboxDecide
      .request(props.client, { proposalId: proposal.id, decision })
      .then((reply) => {
        brainInboxDecide.interpret(reply)
        triggerSuccess()
        props.onDecided()
      })
      .catch(() => {
        triggerError()
        Alert.alert(t('home.more.brainDecideFailed', 'Couldn’t save your decision'))
      })
      .finally(() => setBusy(false))
  }
  return (
    <View style={[styles.card, styles.askCard]}>
      <Text style={styles.tag}>
        {proposal.pageId
          ? t('home.more.brainRewrite', 'Rewrites a page')
          : t('home.more.brainNew', 'New page')}
      </Text>
      <Text style={styles.cardTitle}>{proposal.title}</Text>
      <Text style={styles.cardBody} numberOfLines={6}>
        {proposal.body}
      </Text>
      {proposal.reason ? <Text style={styles.cardMeta}>{proposal.reason}</Text> : null}
      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={() => decide('approve')}
          style={({ pressed }) => [styles.primaryButton, pressed && pressedStyle]}
        >
          <Text style={styles.primaryLabel}>{t('home.more.brainApprove', 'Approve')}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={() => decide('reject')}
          style={({ pressed }) => [styles.secondaryButton, pressed && pressedStyle]}
        >
          <Text style={styles.secondaryLabel}>{t('home.more.brainReject', 'Reject')}</Text>
        </Pressable>
      </View>
    </View>
  )
}

function BrainPageRow(props: {
  page: PhoneBrainPage
  open: boolean
  client: RpcClient
  onToggle: () => void
  onChanged: () => void
}) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(homeSectionStylesSheet)
  const now = useNow(60_000, props.open)
  const { page } = props
  const verify = () =>
    void brainPageVerify
      .request(props.client, { pageId: page.id })
      .then((reply) => {
        brainPageVerify.interpret(reply)
        triggerSuccess()
        props.onChanged()
      })
      .catch(() => triggerError())
  const forget = () =>
    Alert.alert(
      t('home.more.brainForgetTitle', 'Forget “{{title}}”?', { title: page.title }),
      t('home.more.brainForgetMessage', 'Agents stop seeing this page.'),
      [
        { text: t('common.cancel', 'Cancel'), style: 'cancel' },
        {
          text: t('home.more.brainForget', 'Forget'),
          style: 'destructive',
          onPress: () =>
            void brainPageForget
              .request(props.client, { pageId: page.id })
              .then((reply) => {
                brainPageForget.interpret(reply)
                props.onChanged()
              })
              .catch(() => triggerError())
        }
      ]
    )
  return (
    <ListRow
      title={page.title || page.slug}
      subtitle={page.tags.length > 0 ? page.tags.join(' · ') : undefined}
      expanded={props.open}
      onPress={props.onToggle}
      detail={
        props.open ? (
          <View style={styles.statusRowColumn}>
            <Text style={styles.cardBody}>
              {page.body.length > BODY_PREVIEW_CHARS
                ? `${page.body.slice(0, BODY_PREVIEW_CHARS)}…`
                : page.body}
            </Text>
            <Text style={styles.cardMeta}>
              {page.verifiedAt
                ? t('home.more.brainVerifiedAt', 'Checked {{ago}}', {
                    ago: formatTimeAgo(page.verifiedAt, now, t)
                  })
                : t('home.more.brainUpdatedAt', 'Updated {{ago}}', {
                    ago: formatTimeAgo(page.updatedAt, now, t)
                  })}
            </Text>
            <View style={styles.actions}>
              <Pressable
                accessibilityRole="button"
                onPress={verify}
                style={({ pressed }) => [styles.secondaryButton, pressed && pressedStyle]}
              >
                <Text style={styles.secondaryLabel}>
                  {t('home.more.brainStillTrue', 'Still true')}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={forget}
                style={({ pressed }) => [styles.secondaryButton, pressed && pressedStyle]}
              >
                <Text style={styles.destructiveLabel}>{t('home.more.brainForget', 'Forget')}</Text>
              </Pressable>
            </View>
          </View>
        ) : undefined
      }
    />
  )
}
