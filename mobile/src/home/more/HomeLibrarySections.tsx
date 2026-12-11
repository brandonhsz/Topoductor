// More's Skills, Plugins and Artifacts: what each computer has installed or published.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { FileText, Puzzle, Sparkles } from 'lucide-react-native'
import { useState } from 'react'
import { Alert } from 'react-native'
import { MobileSearchField } from '../../components/controls/MobileSearchField'
import { MobileSwitch } from '../../components/controls/MobileSwitch'
import { MobileStateView } from '../../components/feedback/MobileStateView'
import { ListGroup, ListRow } from '../../components/list/ListGroup'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { openExternalLink } from '../../platform/external-links/external-link'
import { triggerError } from '../../platform/haptics/haptics'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { MobileHomeSectionHeading } from '../MobileHomeSectionHeading'
import { HomeHostSection, HomeSectionReadError, type HomeHostSectionHosts } from './HomeHostSection'
import {
  homeArtifactsRead,
  homePluginSetEnabled,
  homePluginsRead,
  homeSkillsRead,
  type PhonePlugin,
  type PhoneSkill
} from './home-library-operations'

type SectionProps = HomeHostSectionHosts & { bottomInset: number }

export function HomeSkillsSection(props: SectionProps) {
  const t = useMobileTranslation()
  const queryClient = useQueryClient()
  return (
    <HomeHostSection
      {...props}
      title={t('home.more.skills', 'Skills')}
      icon={Sparkles}
      pickerTitle={t('home.more.skillsFor', 'Show the skills of')}
      onRefresh={() => queryClient.refetchQueries({ queryKey: ['home-skills'] })}
    >
      {(host) => <SkillsBody key={host.id} hostId={host.id} client={host.client} />}
    </HomeHostSection>
  )
}

function SkillsBody(props: { hostId: string; client: RpcClient }) {
  const t = useMobileTranslation()
  const [query, setQuery] = useState('')
  const skills = useQuery({
    queryKey: ['home-skills', props.hostId],
    queryFn: async () => homeSkillsRead.interpret(await homeSkillsRead.request(props.client, {})),
    retry: false
  })
  if (skills.error) {
    return (
      <HomeSectionReadError
        icon={Sparkles}
        error={skills.error}
        onRetry={() => void skills.refetch()}
      />
    )
  }
  if (!skills.data) {
    return <MobileStateView loading title={t('home.more.skillsLoading', 'Looking for skills…')} />
  }
  const needle = query.trim().toLowerCase()
  // The phone sends no snapshot id, so the host always lists; «unchanged» reads as nothing new to show.
  const listed = skills.data.kind === 'unchanged' ? [] : skills.data.skills
  const matching = listed.filter(
    (skill) =>
      needle === '' ||
      skill.name.toLowerCase().includes(needle) ||
      (skill.description ?? '').toLowerCase().includes(needle)
  )
  // The desktop's grouping: your own, a project's, Topo's bundled ones, and plugins'.
  const groups: { title: string; skills: PhoneSkill[] }[] = [
    {
      title: t('home.more.skillsHome', 'Yours'),
      skills: matching.filter((s) => s.sourceKind === 'home')
    },
    {
      title: t('home.more.skillsRepo', 'Projects'),
      skills: matching.filter((s) => s.sourceKind === 'repo')
    },
    {
      title: t('home.more.skillsBundled', 'Topo'),
      skills: matching.filter((s) => s.sourceKind === 'bundled')
    },
    {
      title: t('home.more.skillsPlugin', 'Plugins'),
      skills: matching.filter((s) => s.sourceKind === 'plugin')
    }
  ].filter((group) => group.skills.length > 0)
  return (
    <>
      <MobileSearchField
        value={query}
        onChangeText={setQuery}
        placeholder={t('home.more.skillsSearch', 'Search skills')}
        showClear={query !== ''}
        onClear={() => setQuery('')}
        clearAccessibilityLabel={t('common.clear', 'Clear')}
      />
      {groups.length === 0 ? (
        <MobileStateView
          icon={Sparkles}
          title={
            needle === ''
              ? t('home.more.skillsEmpty', 'No skills on this computer')
              : t('home.more.skillsNoMatch', 'No skill matches')
          }
        />
      ) : (
        groups.map((group, index) => (
          <SkillGroup
            key={group.title}
            title={group.title}
            skills={group.skills}
            first={index === 0}
          />
        ))
      )}
    </>
  )
}

function SkillGroup(props: { title: string; skills: PhoneSkill[]; first: boolean }) {
  return (
    <>
      <MobileHomeSectionHeading
        title={props.title}
        count={props.skills.length}
        first={props.first}
      />
      <ListGroup>
        {props.skills.map((skill) => (
          <ListRow
            key={skill.id}
            title={skill.name}
            subtitle={skill.description ?? skill.sourceLabel}
            subtitleLines={2}
            value={skill.providers.join(', ')}
          />
        ))}
      </ListGroup>
    </>
  )
}

export function HomePluginsSection(props: SectionProps) {
  const t = useMobileTranslation()
  const queryClient = useQueryClient()
  return (
    <HomeHostSection
      {...props}
      title={t('home.more.plugins', 'Plugins')}
      icon={Puzzle}
      pickerTitle={t('home.more.pluginsFor', 'Show the plugins of')}
      onRefresh={() => queryClient.refetchQueries({ queryKey: ['home-plugins'] })}
    >
      {(host) => <PluginsBody key={host.id} hostId={host.id} client={host.client} />}
    </HomeHostSection>
  )
}

function PluginsBody(props: { hostId: string; client: RpcClient }) {
  const t = useMobileTranslation()
  const queryClient = useQueryClient()
  const queryKey = ['home-plugins', props.hostId]
  const plugins = useQuery({
    queryKey,
    queryFn: async () => homePluginsRead.interpret(await homePluginsRead.request(props.client)),
    retry: false
  })
  const [requested, setRequested] = useState<ReadonlyMap<string, boolean>>(new Map())
  if (plugins.error) {
    return (
      <HomeSectionReadError
        icon={Puzzle}
        error={plugins.error}
        onRetry={() => void plugins.refetch()}
      />
    )
  }
  if (!plugins.data) {
    return <MobileStateView loading title={t('home.more.pluginsLoading', 'Loading plugins…')} />
  }
  if (plugins.data.length === 0) {
    return (
      <MobileStateView icon={Puzzle} title={t('home.more.pluginsEmpty', 'No plugins installed')} />
    )
  }
  const toggle = (plugin: PhonePlugin, enabled: boolean) => {
    setRequested((previous) => new Map(previous).set(plugin.pluginKey, enabled))
    void homePluginSetEnabled
      .request(props.client, { pluginKey: plugin.pluginKey, enabled })
      .then((reply) => {
        homePluginSetEnabled.interpret(reply)
        return queryClient.invalidateQueries({ queryKey })
      })
      .catch(() => {
        triggerError()
        // A plugin that asks for new permissions is approved where its consent sheet lives.
        Alert.alert(
          t('home.more.pluginToggleFailed', 'Couldn’t change {{name}}', { name: plugin.name }),
          t('home.more.pluginToggleOnDesktop', 'Open Plugins on your computer to review it.')
        )
      })
      .finally(() =>
        setRequested((previous) => {
          const next = new Map(previous)
          next.delete(plugin.pluginKey)
          return next
        })
      )
  }
  return (
    <>
      <MobileHomeSectionHeading
        title={t('home.more.pluginsInstalled', 'Installed')}
        count={plugins.data.length}
        first
      />
      <ListGroup>
        {plugins.data.map((plugin) => {
          const enabled = requested.get(plugin.pluginKey) ?? plugin.status !== 'disabled'
          return (
            <ListRow
              key={plugin.pluginKey}
              title={plugin.name}
              subtitle={
                plugin.error ??
                ([plugin.publisher, plugin.version].filter(Boolean).join(' · ') || undefined)
              }
              accessory={
                <MobileSwitch
                  value={enabled}
                  disabled={plugin.requiredByTeam === true || requested.has(plugin.pluginKey)}
                  accessibilityLabel={plugin.name}
                  onValueChange={(value) => toggle(plugin, value)}
                />
              }
            />
          )
        })}
      </ListGroup>
    </>
  )
}

export function HomeArtifactsSection(props: SectionProps) {
  const t = useMobileTranslation()
  const queryClient = useQueryClient()
  return (
    <HomeHostSection
      {...props}
      title={t('home.more.artifacts', 'Artifacts')}
      icon={FileText}
      pickerTitle={t('home.more.artifactsFor', 'Show the artifacts of')}
      onRefresh={() => queryClient.refetchQueries({ queryKey: ['home-artifacts'] })}
    >
      {(host) => <ArtifactsBody key={host.id} hostId={host.id} client={host.client} />}
    </HomeHostSection>
  )
}

function ArtifactsBody(props: { hostId: string; client: RpcClient }) {
  const t = useMobileTranslation()
  const artifacts = useQuery({
    queryKey: ['home-artifacts', props.hostId],
    queryFn: async () =>
      homeArtifactsRead.interpret(await homeArtifactsRead.request(props.client, {})),
    retry: false
  })
  if (artifacts.error) {
    return (
      <HomeSectionReadError
        icon={FileText}
        error={artifacts.error}
        onRetry={() => void artifacts.refetch()}
      />
    )
  }
  if (!artifacts.data) {
    return <MobileStateView loading title={t('home.more.artifactsLoading', 'Loading artifacts…')} />
  }
  if (artifacts.data.status !== 'ok') {
    return (
      <MobileStateView
        icon={FileText}
        title={t('home.more.artifactsSignIn', 'Sign in to Topo on your computer')}
        message={t(
          'home.more.artifactsSignInMessage',
          'Artifacts are published with your Topo account; sign in there to list them here.'
        )}
      />
    )
  }
  const live = artifacts.data.value.artifacts.filter((entry) => entry.artifact.deletedAt === null)
  if (live.length === 0) {
    return (
      <MobileStateView
        icon={FileText}
        title={t('home.more.artifactsEmpty', 'Nothing published yet')}
      />
    )
  }
  return (
    <>
      <MobileHomeSectionHeading
        title={t('home.more.artifactsPublished', 'Published')}
        count={live.length}
        first
      />
      <ListGroup>
        {live.map((entry) => (
          <ListRow
            key={entry.artifact.slug}
            title={entry.artifact.title ?? entry.artifact.originalFileName ?? entry.artifact.slug}
            subtitle={entry.artifact.updatedAt.slice(0, 10)}
            navigates
            accessibilityRole="link"
            onPress={() => void openExternalLink(entry.shareUrl)}
          />
        ))}
      </ListGroup>
    </>
  )
}
