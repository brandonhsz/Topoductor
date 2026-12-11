// Fake Workflows runs, Second Brain, skills, plugins and artifacts for the phone's redesigned Home.
import type { RpcRequest, RpcResponse } from './mock-server-rpc-handlers'

type Respond = (response: RpcResponse) => void
type Success = (id: string, result: unknown) => RpcResponse
type ErrorResponse = (id: string, code: string, message: string) => RpcResponse

const now = Date.now()

const runs = [
  {
    id: 'run-review',
    flowId: 'flow-ticket',
    flowName: 'Ticket a PR',
    worktreeId: 'repo-1::/work/checkout-fix',
    status: 'waiting',
    mode: 'orchestrated',
    pendingCount: 1,
    createdAt: now - 40 * 60_000,
    updatedAt: now - 2 * 60_000,
    steps: [
      step('s-1', 'Entender el ticket', 'done', 'claude', 'Resumen listo.'),
      step('s-2', 'Implementar', 'done', 'codex', 'Cambié 4 archivos; pruebas verdes.'),
      step('s-3', 'Revisión humana', 'waiting', null, '')
    ],
    pending: [
      {
        id: 'decision-1',
        stepId: 's-3',
        nodeId: 'review',
        title: 'Revisión humana',
        reason: 'human',
        prompt: '¿Abro el PR con estos cambios?',
        context: [{ key: 'Archivos', value: '4' }],
        choices: ['Aprobar', 'Pedir cambios'],
        fields: [],
        createdAt: now - 2 * 60_000
      }
    ],
    error: null
  },
  {
    id: 'run-docs',
    flowId: 'flow-docs',
    flowName: 'Documentar release',
    worktreeId: 'repo-1::/work/release-notes',
    status: 'running',
    mode: 'chat',
    pendingCount: 0,
    createdAt: now - 10 * 60_000,
    updatedAt: now - 30_000,
    steps: [step('s-1', 'Leer commits', 'running', 'claude', '')],
    pending: [],
    error: null
  }
]

function step(id: string, title: string, status: string, agent: string | null, output: string) {
  return {
    id,
    title,
    status,
    agent,
    output,
    outcome: null,
    error: null,
    startedAt: now,
    endedAt: null
  }
}

const pages = [
  {
    id: 'page-1',
    scope: 'global',
    slug: 'responder-en-espanol',
    title: 'Responder en español',
    body: 'El dueño prefiere que los agentes respondan en español.',
    tags: ['preferencia'],
    verifiedAt: now - 3 * 86_400_000,
    updatedAt: now - 3 * 86_400_000
  }
]

let proposals = [
  {
    id: 'proposal-1',
    pageId: null,
    scope: 'repo:topo',
    title: 'Los PR llevan sección Performance',
    body: 'Todo PR describe su impacto en rendimiento bajo ## Performance.',
    reason: 'El revisor lo pidió dos veces esta semana.',
    proposedBy: 'agent',
    status: 'pending',
    createdAt: now - 3_600_000
  }
]

export function handleMockDesktopParityRequest(
  request: RpcRequest,
  respond: Respond,
  success: Success,
  error: ErrorResponse
): boolean {
  const params = request.params ?? {}
  switch (request.method) {
    case 'harness.runs.list':
      respond(
        success(
          request.id,
          runs.map(({ steps: _steps, pending: _pending, ...summary }) => summary)
        )
      )
      return true
    case 'harness.runs.get':
    case 'harness.runs.answer': {
      const run = runs.find((entry) => entry.id === params.runId)
      if (!run) {
        respond(error(request.id, 'harness_run_not_found', String(params.runId)))
        return true
      }
      if (request.method === 'harness.runs.answer') {
        run.pending = []
        run.pendingCount = 0
        run.status = 'running'
      }
      respond(success(request.id, run))
      return true
    }
    case 'harness.runs.stop': {
      const run = runs.find((entry) => entry.id === params.runId)
      if (run) {
        run.status = 'stopped'
        run.pending = []
        run.pendingCount = 0
      }
      respond(success(request.id, { stopped: params.runId }))
      return true
    }
    case 'brain.pages':
      respond(success(request.id, pages))
      return true
    case 'brain.inbox.list':
      respond(success(request.id, proposals))
      return true
    case 'brain.inbox.decide':
      proposals = proposals.filter((proposal) => proposal.id !== params.proposalId)
      respond(success(request.id, null))
      return true
    case 'brain.verify':
    case 'brain.forget':
      respond(success(request.id, pages[0]))
      return true
    case 'brain.searchMisses':
      respond(success(request.id, [{ query: 'deploy de staging', scopes: ['global'], at: now }]))
      return true
    case 'skills.discover':
      respond(
        success(request.id, {
          skills: [
            {
              id: 'skill-1',
              name: 'release-local',
              description: 'Saca un release de Topo desde este Mac.',
              providers: ['claude'],
              sourceKind: 'home',
              sourceLabel: '~/.claude/skills',
              rootPath: '/home/.claude/skills',
              directoryPath: '/home/.claude/skills/release-local',
              skillFilePath: '/home/.claude/skills/release-local/SKILL.md',
              installed: true,
              updatedAt: now
            }
          ],
          sources: [],
          scannedAt: now
        })
      )
      return true
    case 'plugins.list':
      respond(
        success(request.id, [
          {
            pluginKey: 'topo/pomodoro',
            consentFingerprint: null,
            name: 'Pomodoro',
            version: '1.2.0',
            publisher: 'Topo',
            status: 'running',
            needsReconsent: false,
            official: true,
            bundled: false
          }
        ])
      )
      return true
    case 'plugins.setEnabled':
      respond(success(request.id, { ok: true }))
      return true
    case 'artifacts.list':
      respond(success(request.id, { status: 'reconnect-required' }))
      return true
    default:
      return false
  }
}
