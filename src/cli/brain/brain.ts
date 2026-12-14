import type { CommandHandler } from '../dispatch/dispatch'
import {
  getOptionalPositiveIntegerFlag,
  getOptionalStringFlag,
  getRepeatedStringFlag,
  getRequiredStringFlag
} from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import type {
  BrainIndex,
  BrainPage,
  BrainPageSummary,
  BrainProposal,
  BrainSearchHit
} from '../../shared/brain/brain-types'
import { readCallerFile } from '../harness/harness-caller'
import { readInjectedAgentSessionId } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'

/** Unlike Harness, a caller outside any workspace still reaches the global memory. */
function callerParams(
  flags: Map<string, string | boolean>,
  isRemote: boolean
): { sessionId?: string; worktreeId?: string } {
  const worktreeId = getOptionalStringFlag(flags, 'worktree') ?? process.env.TOPO_WORKTREE_ID
  const sessionId = isRemote ? undefined : readInjectedAgentSessionId()
  return {
    ...(sessionId ? { sessionId } : {}),
    ...(worktreeId ? { worktreeId } : {})
  }
}

function formatSummary(page: BrainPageSummary): string {
  return `${page.id}  ${page.title}  (${page.slug}, ${page.scope})`
}

function formatHits(hits: BrainSearchHit[]): string {
  if (hits.length === 0) {
    return 'Nothing in the second brain matches.'
  }
  return hits.map((hit) => `${formatSummary(hit)}\n    ${hit.snippet}`).join('\n')
}

function formatPage(page: BrainPage): string {
  const verified = page.verifiedAt ? new Date(page.verifiedAt).toISOString().slice(0, 10) : 'never'
  return [
    `# ${page.title}`,
    `id: ${page.id}  slug: ${page.slug}  scope: ${page.scope}  verified: ${verified}`,
    ...(page.tags.length > 0 ? [`tags: ${page.tags.join(', ')}`] : []),
    '',
    page.body
  ].join('\n')
}

function formatProposal(proposal: BrainProposal): string {
  return [
    `${proposal.id}  ${proposal.title}  (${proposal.scope}${proposal.pageId ? `, edits ${proposal.pageId}` : ''})`,
    ...(proposal.reason ? [`    why: ${proposal.reason}`] : []),
    ...proposal.body.split('\n').map((line) => `    ${line}`)
  ].join('\n')
}

async function bodyOf(flags: Map<string, string | boolean>): Promise<string> {
  const inline = getOptionalStringFlag(flags, 'body')
  const file = getOptionalStringFlag(flags, 'body-file')
  if ((inline === undefined) === (file === undefined)) {
    throw new RuntimeClientError('invalid_argument', 'Pass exactly one of --body or --body-file.')
  }
  return inline ?? (await readCallerFile(file!))
}

function scopeOf(flags: Map<string, string | boolean>): 'global' | 'here' | undefined {
  const scope = getOptionalStringFlag(flags, 'scope')
  if (scope === undefined || scope === 'global' || scope === 'here') {
    return scope
  }
  throw new RuntimeClientError('invalid_argument', '--scope must be global or here.')
}

export const BRAIN_HANDLERS: Record<string, CommandHandler> = {
  'brain search': async ({ flags, client, json }) => {
    const limit = getOptionalPositiveIntegerFlag(flags, 'limit')
    printResult(
      await client.call<BrainSearchHit[]>('brain.search', {
        ...callerParams(flags, client.isRemote),
        query: getRequiredStringFlag(flags, 'query'),
        ...(limit === undefined ? {} : { limit })
      }),
      json,
      formatHits
    )
  },
  'brain read': async ({ flags, client, json }) => {
    printResult(
      await client.call<BrainPage>('brain.read', {
        ...callerParams(flags, client.isRemote),
        page: getRequiredStringFlag(flags, 'page')
      }),
      json,
      formatPage
    )
  },
  'brain list': async ({ flags, client, json }) => {
    printResult(
      await client.call<BrainPageSummary[]>('brain.list', callerParams(flags, client.isRemote)),
      json,
      (pages) =>
        pages.length === 0 ? 'The second brain is empty here.' : pages.map(formatSummary).join('\n')
    )
  },
  'brain index': async ({ flags, client, json }) => {
    printResult(
      await client.call<BrainIndex>('brain.index', callerParams(flags, client.isRemote)),
      json,
      (index) =>
        [
          index.markdown || 'The second brain is empty here.',
          ...(index.truncated ? [`(${index.pages} pages; search for the rest)`] : [])
        ].join('\n')
    )
  },
  'brain propose': async ({ flags, client, json }) => {
    const page = getOptionalStringFlag(flags, 'page')
    const scope = scopeOf(flags)
    const reason = getOptionalStringFlag(flags, 'reason')
    printResult(
      await client.call<BrainProposal>('brain.propose', {
        ...callerParams(flags, client.isRemote),
        title: getRequiredStringFlag(flags, 'title'),
        body: await bodyOf(flags),
        tags: getRepeatedStringFlag(flags, 'tag'),
        sources: getRepeatedStringFlag(flags, 'source'),
        ...(page ? { pageId: page } : {}),
        ...(scope ? { scope } : {}),
        ...(reason ? { reason } : {})
      }),
      json,
      (proposal) =>
        `Proposed ${proposal.id} for ${proposal.scope}. It waits in the owner’s inbox (topo brain inbox).`
    )
  },
  'brain inbox': async ({ client, json }) => {
    printResult(await client.call<BrainProposal[]>('brain.inbox.list', {}), json, (proposals) =>
      proposals.length === 0 ? 'No proposals waiting.' : proposals.map(formatProposal).join('\n\n')
    )
  },
  'brain approve': async ({ flags, client, json }) => {
    printResult(
      await client.call<BrainPage | null>('brain.inbox.decide', {
        proposalId: getRequiredStringFlag(flags, 'proposal'),
        decision: 'approve'
      }),
      json,
      (page) => (page ? `Saved ${page.id} (${page.slug}, ${page.scope}).` : 'Nothing saved.')
    )
  },
  'brain reject': async ({ flags, client, json }) => {
    const proposalId = getRequiredStringFlag(flags, 'proposal')
    printResult(
      await client.call<null>('brain.inbox.decide', { proposalId, decision: 'reject' }),
      json,
      () => `Rejected ${proposalId}.`
    )
  },
  'brain verify': async ({ flags, client, json }) => {
    printResult(
      await client.call<BrainPage>('brain.verify', {
        pageId: getRequiredStringFlag(flags, 'page')
      }),
      json,
      (page) => `Verified ${page.id} (${page.slug}).`
    )
  },
  'brain forget': async ({ flags, client, json }) => {
    printResult(
      await client.call<{ forgotten: string }>('brain.forget', {
        pageId: getRequiredStringFlag(flags, 'page')
      }),
      json,
      (result) => `Forgot ${result.forgotten}.`
    )
  }
}
