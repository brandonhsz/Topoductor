import type {
  ClaudeArtifactPublishEvent,
  ClaudeArtifactRenderMode
} from '../../artifacts/claude-artifacts'
import {
  parseClaudeArtifactPublish,
  parseClaudeArtifactUrl
} from '../../artifacts/claude-artifact-publish-parse'
import type { NativeChatMessage } from '../native-chat-types'
import { pairToolBlocks } from './native-chat-tool-pairs'

export type NativeChatClaudeArtifactKind = 'page' | 'design' | 'deck' | 'document' | 'artifact'

export type NativeChatClaudeArtifactVersion = {
  versionId: string | null
  versionNumber: number | null
}

/** One artifact as the whole conversation knows it: its newest publish wins. */
export type NativeChatClaudeArtifact = {
  artifactKey: string
  artifactUrl: string
  title: string | null
  typeUrl: string | null
  renderMode: ClaudeArtifactRenderMode
  kind: NativeChatClaudeArtifactKind
  latest: NativeChatClaudeArtifactVersion
  publishCount: number
  /** Only known from a link the user sent; the host learns it through `registerPasted`. */
  pasted?: true
}

/** The card sits in the turn that first published the artifact; later turns that republish it
 *  carry an `update` line pointing back at the same artifact. */
export type NativeChatTurnClaudeArtifact =
  | { role: 'card'; artifact: NativeChatClaudeArtifact }
  | {
      role: 'update'
      artifact: NativeChatClaudeArtifact
      version: NativeChatClaudeArtifactVersion
    }

export type NativeChatTurnClaudeArtifacts = {
  byTurn: ReadonlyMap<string, readonly NativeChatTurnClaudeArtifact[]>
}

type Publish = { event: ClaudeArtifactPublishEvent; markdown: boolean }

/** What one message's own calls did; a message's blocks never change once written. */
type MessageEvidence = {
  publishes: readonly Publish[]
  /** Type URLs a quickstart offered, with the intent it was asked for. */
  typeIntents: readonly (readonly [string, string])[]
  /** claude.ai artifact links the user sent. */
  pasted: readonly { artifactUrl: string; artifactKey: string }[]
}

/** Reused across transcript updates so a streaming reply rescans only rows that changed. */
export type NativeChatClaudeArtifactsCache = WeakMap<NativeChatMessage, MessageEvidence>

const ARTIFACT_URLS = /https:\/\/claude\.ai\/(?:code\/)?artifact\/[A-Za-z0-9-]+/gu
const INTENT_KIND: Record<string, NativeChatClaudeArtifactKind> = {
  design: 'design',
  slides: 'deck',
  document: 'document'
}

function isFieldRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function fields(value: unknown): Record<string, unknown> | null {
  return isFieldRecord(value) ? value : null
}

/** Claude's structured results can reach the transcript as JSON text. */
function resultValue(output: string): unknown {
  const trimmed = output.trimStart()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    return output
  }
  try {
    const parsed: unknown = JSON.parse(trimmed)
    return parsed
  } catch {
    return output
  }
}

function urlsIn(text: string): string[] {
  return [...text.matchAll(ARTIFACT_URLS)]
    .map((match) => parseClaudeArtifactUrl(match[0])?.artifactUrl)
    .filter((url): url is string => url !== undefined)
}

function pastedLinks(message: NativeChatMessage): MessageEvidence['pasted'] {
  if (message.role !== 'user') {
    return []
  }
  const links: { artifactUrl: string; artifactKey: string }[] = []
  for (const block of message.blocks) {
    if (block.type !== 'text') {
      continue
    }
    for (const match of block.text.matchAll(ARTIFACT_URLS)) {
      const before = match.index > 0 ? block.text[match.index - 1] : ''
      const link = /[A-Za-z0-9]/u.test(before) ? null : parseClaudeArtifactUrl(match[0])
      if (link && !links.some((known) => known.artifactKey === link.artifactKey)) {
        links.push(link)
      }
    }
  }
  return links
}

function messageEvidence(message: NativeChatMessage): MessageEvidence {
  const publishes: Publish[] = []
  const typeIntents: (readonly [string, string])[] = []
  for (const { call, result } of pairToolBlocks(message.blocks)) {
    if (!call || !result || result.isError || call.state === 'running') {
      continue
    }
    const input = fields(call.input)
    if (input?.action === 'quickstart' && typeof input.intent === 'string') {
      for (const url of urlsIn(result.output)) {
        typeIntents.push([url, input.intent])
      }
      continue
    }
    // The publish line leads the result, so a head cut short still names the artifact.
    const event = parseClaudeArtifactPublish(call.name, call.input, resultValue(result.output))
    if (event) {
      const filePath = typeof input?.file_path === 'string' ? input.file_path : ''
      publishes.push({ event, markdown: /\.md$/iu.test(filePath) })
    }
  }
  return { publishes, typeIntents, pasted: pastedLinks(message) }
}

function artifactKind(
  renderMode: ClaudeArtifactRenderMode,
  typeUrl: string | null,
  markdown: boolean,
  intents: ReadonlyMap<string, string | null>
): NativeChatClaudeArtifactKind {
  if (typeUrl) {
    const intent = intents.get(typeUrl)
    return (intent && INTENT_KIND[intent]) || 'artifact'
  }
  if (markdown) {
    return 'document'
  }
  return renderMode === 'topo-copy' ? 'page' : 'artifact'
}

type Building = {
  artifact: NativeChatClaudeArtifact
  markdown: boolean
  firstTurnKey: string
}

/** Artifacts each turn published, counting subagents' calls in their owning turn. A partly loaded
 *  turn shows none; the first loaded turn that publishes an artifact holds its card. */
export function nativeChatTurnClaudeArtifacts(
  messages: readonly NativeChatMessage[],
  turnKeys: readonly (string | undefined)[],
  options: { partialTurnKey?: string; cache?: NativeChatClaudeArtifactsCache } = {}
): NativeChatTurnClaudeArtifacts {
  const intents = new Map<string, string | null>()
  const placed: { turnKey: string; key: string; version: NativeChatClaudeArtifactVersion }[] = []
  const artifacts = new Map<string, Building>()
  for (const [index, message] of messages.entries()) {
    let evidence = options.cache?.get(message)
    if (!evidence) {
      evidence = messageEvidence(message)
      options.cache?.set(message, evidence)
    }
    for (const [url, intent] of evidence.typeIntents) {
      // A type offered for two intents names neither.
      intents.set(url, intents.has(url) && intents.get(url) !== intent ? null : intent)
    }
    const turnKey = turnKeys[index]
    if (!turnKey || turnKey === options.partialTurnKey) {
      continue
    }
    for (const { event, markdown } of evidence.publishes) {
      const version = { versionId: event.versionId, versionNumber: event.versionNumber }
      const known = artifacts.get(event.artifactKey)
      if (known?.artifact.pasted) {
        // Claude published what the user had only linked: the card now shows the publish.
        known.artifact = {
          ...known.artifact,
          title: event.title,
          typeUrl: event.typeUrl,
          renderMode: event.renderMode,
          latest: version,
          publishCount: 1
        }
        delete known.artifact.pasted
        known.markdown = markdown
      } else if (!known) {
        artifacts.set(event.artifactKey, {
          artifact: {
            artifactKey: event.artifactKey,
            artifactUrl: event.artifactUrl,
            title: event.title,
            typeUrl: event.typeUrl,
            renderMode: event.renderMode,
            kind: 'page',
            latest: version,
            publishCount: 1
          },
          markdown,
          firstTurnKey: turnKey
        })
      } else {
        const { artifact } = known
        artifact.title = event.title ?? artifact.title
        artifact.typeUrl = event.typeUrl ?? artifact.typeUrl
        if (event.renderMode === 'claude-viewer') {
          artifact.renderMode = 'claude-viewer'
        }
        artifact.latest = version
        artifact.publishCount += 1
        known.markdown ||= markdown
      }
      placed.push({ turnKey, key: event.artifactKey, version })
    }
    for (const { artifactUrl, artifactKey } of evidence.pasted) {
      if (artifacts.has(artifactKey)) {
        continue
      }
      const version = { versionId: null, versionNumber: null }
      artifacts.set(artifactKey, {
        artifact: {
          artifactKey,
          artifactUrl,
          title: null,
          typeUrl: null,
          renderMode: 'claude-viewer',
          kind: 'artifact',
          latest: version,
          publishCount: 0,
          pasted: true
        },
        markdown: false,
        firstTurnKey: turnKey
      })
      placed.push({ turnKey, key: artifactKey, version })
    }
  }
  for (const { artifact, markdown } of artifacts.values()) {
    artifact.kind = artifactKind(artifact.renderMode, artifact.typeUrl, markdown, intents)
  }
  const byTurn = new Map<string, NativeChatTurnClaudeArtifact[]>()
  for (const { turnKey, key, version } of placed) {
    const building = artifacts.get(key)!
    const list = byTurn.get(turnKey) ?? []
    const existing = list.findIndex((entry) => entry.artifact.artifactKey === key)
    const entry: NativeChatTurnClaudeArtifact =
      building.firstTurnKey === turnKey
        ? { role: 'card', artifact: building.artifact }
        : { role: 'update', artifact: building.artifact, version }
    if (existing === -1) {
      list.push(entry)
    } else {
      list[existing] = entry
    }
    byTurn.set(turnKey, list)
  }
  return { byTurn }
}
