import { defineFixture } from '../../../../component-fixtures/component-fixture'
import type {
  NativeChatClaudeArtifact,
  NativeChatTurnClaudeArtifact
} from '../../../../../../shared/native-chat/tools/native-chat-claude-artifacts'
import { NativeChatClaudeArtifactCard } from './NativeChatClaudeArtifactCard'

const KEY = '5BLZHbn4X7qqgDZVKeZrDi'
const PAGE = `<!doctype html><html><body style="margin:0;font-family:system-ui;background:#f6f2ea;color:#2b2620">
<header style="padding:40px 56px;background:#2b2620;color:#f6f2ea;font-size:44px;font-weight:600">Libreta de direcciones</header>
<main style="padding:40px 56px;display:grid;grid-template-columns:repeat(3,1fr);gap:28px">
${['Ana Ruiz', 'Bruno Díaz', 'Carla Soto', 'Diego Paz', 'Elena Gil', 'Félix Mar']
  .map(
    (name) =>
      `<div style="background:#fff;border-radius:16px;padding:28px;font-size:28px;box-shadow:0 1px 3px #0002">${name}<div style="font-size:20px;color:#8a8073;margin-top:8px">+52 55 0000 0000</div></div>`
  )
  .join('')}
</main></body></html>`

function artifact(overrides: Partial<NativeChatClaudeArtifact> = {}): NativeChatClaudeArtifact {
  return {
    artifactKey: KEY,
    artifactUrl: `https://claude.ai/artifact/${KEY}`,
    title: 'Libreta de direcciones',
    typeUrl: null,
    renderMode: 'topo-copy',
    kind: 'page',
    latest: { versionId: 'v3', versionNumber: 3 },
    publishCount: 3,
    ...overrides
  }
}

function answerRuntime(results: Record<string, unknown>): () => void {
  return () => {
    Object.assign(window.api.runtime, {
      call: async ({ method }: { method: string }) =>
        method in results
          ? { id: '1', ok: true, result: results[method], _meta: { runtimeId: 'fixture' } }
          : { id: '1', ok: false, error: { code: 'method_not_found', message: method } }
    })
  }
}

const pageEntries: NativeChatTurnClaudeArtifact[] = [{ role: 'card', artifact: artifact() }]

export const page = defineFixture({
  width: 640,
  setup: answerRuntime({
    'artifacts.claude.get': { status: 'not-found' },
    'artifacts.claude.view': {
      status: 'ok',
      value: {
        mode: 'topo-copy',
        versionId: 'v3',
        contentUrl: `data:text/html;charset=utf-8,${encodeURIComponent(PAGE)}`,
        expiresAt: new Date(Date.now() + 15 * 60_000).toISOString()
      }
    }
  }),
  render: () => <NativeChatClaudeArtifactCard entries={pageEntries} />
})

export const updated = defineFixture({
  ...page,
  store: {
    claudeArtifactPanel: {
      recordId: null,
      versionId: null,
      updatedRecordIds: { [KEY]: 4 },
      origin: null
    }
  }
})

export const narrow = defineFixture({ ...page, width: 360 })

const designEntries: NativeChatTurnClaudeArtifact[] = [
  {
    role: 'card',
    artifact: artifact({
      title: 'Hidden worktrees como children',
      renderMode: 'claude-viewer',
      kind: 'design',
      typeUrl: 'https://claude.ai/artifact/QKN21svewxgyPb6SYRqWnd',
      artifactKey: 'FPwQRzviTAZHuQHWBJ7tvR',
      latest: { versionId: '1796669995-d6da', versionNumber: 9 }
    })
  },
  {
    role: 'update',
    artifact: artifact(),
    version: { versionId: 'v3', versionNumber: 3 }
  }
]

export const design = defineFixture({
  width: 640,
  setup: answerRuntime({ 'artifacts.claude.get': { status: 'not-found' } }),
  render: () => <NativeChatClaudeArtifactCard entries={designEntries} />
})

export const copying = defineFixture({
  width: 640,
  setup: answerRuntime({
    'artifacts.claude.get': {
      status: 'ok',
      value: {
        id: KEY,
        artifactUrl: `https://claude.ai/artifact/${KEY}`,
        title: 'Libreta de direcciones',
        typeUrl: null,
        renderMode: 'topo-copy',
        origin: { surface: 'chat', worktreeId: null, paneKey: null, agentSessionId: null },
        versions: [
          {
            versionId: 'v3',
            versionNumber: 3,
            publishedAt: new Date().toISOString(),
            snapshot: { status: 'pending' }
          }
        ],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      }
    },
    'artifacts.claude.view': {
      status: 'ok',
      value: {
        mode: 'unavailable',
        versionId: 'v3',
        url: `https://claude.ai/artifact/${KEY}`,
        reason: 'pending'
      }
    }
  }),
  render: () => <NativeChatClaudeArtifactCard entries={pageEntries} />
})
