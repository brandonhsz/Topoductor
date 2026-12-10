// A stand-in for Linear's OAuth, GraphQL API and webhook signing, behind a stubbed fetch. Requests to
// anything else (the desktop's loopback, say) go to the real fetch.
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { vi } from 'vitest'
import { CLOUD_ORIGIN, cloudFetch } from './cloud-test-server'

export const LINEAR_ENV = {
  LINEAR_CLIENT_ID: 'lin_client_test',
  LINEAR_CLIENT_SECRET: 'lin_secret_test',
  LINEAR_WEBHOOK_SECRET: 'lin_wh_secret_test'
}

export function useLinearEnv(): void {
  Object.assign(process.env, LINEAR_ENV)
  delete process.env.TOPO_CLOUD_LINEAR
}

export type FakeLinearUser = {
  id: string
  name: string
  displayName: string
  email: string
  active?: boolean
  admin?: boolean
  guest?: boolean
  app?: boolean
  avatarUrl?: string
}

export type FakeLinearIssue = {
  id: string
  identifier: string
  title: string
  description?: string
  url: string
  team: { id: string; key: string; name: string }
  projectId?: string | null
}

type Org = { id: string; name: string; urlKey: string }
type Grant = { kind: 'user' | 'app'; viewerId: string; orgId: string; challenge?: string; redirectUri: string }

const uuid = () => crypto.randomUUID()

export class FakeLinear {
  readonly org: Org
  readonly appUser: FakeLinearUser
  readonly users: FakeLinearUser[] = []
  readonly issues: FakeLinearIssue[] = []
  readonly comments: { id: string; issueId: string; body: string; createAsUser?: string; url: string }[] = []
  readonly activities: { id: string; agentSessionId: string; content: { type: string; body: string } }[] =
    []
  readonly operations: { name: string; variables: Record<string, unknown> }[] = []
  readonly revoked: string[] = []
  private readonly codes = new Map<string, Grant>()
  private readonly tokens = new Map<string, Grant>()
  private readonly refreshTokens = new Map<string, Grant>()

  constructor(org: Partial<Org> = {}) {
    this.org = { id: uuid(), name: 'Globex', urlKey: 'globex', ...org }
    this.appUser = { id: uuid(), name: 'Topo', displayName: 'topo', email: '', app: true }
  }

  person(overrides: Partial<FakeLinearUser> = {}): FakeLinearUser {
    const id = uuid()
    const user = {
      id,
      name: `Person ${id.slice(0, 4)}`,
      displayName: `person${id.slice(0, 4)}`,
      email: `${id.slice(0, 4)}@globex.test`,
      ...overrides
    }
    this.users.push(user)
    return user
  }

  issue(overrides: Partial<FakeLinearIssue> = {}): FakeLinearIssue {
    const number = this.issues.length + 101
    const issue = {
      id: uuid(),
      identifier: `ENG-${number}`,
      title: `Issue ${number}`,
      description: 'Checkout fails on Safari',
      url: `https://linear.app/${this.org.urlKey}/issue/ENG-${number}/issue-${number}`,
      team: { id: 'team-eng', key: 'ENG', name: 'Engineering' },
      projectId: null,
      ...overrides
    }
    this.issues.push(issue)
    return issue
  }

  /** Routes fetch: Linear's hosts here, everything else to the real fetch. */
  install(): void {
    const real = globalThis.fetch
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input instanceof URL ? input.toString() : input, init)
      const url = new URL(request.url)
      if (url.hostname === 'api.linear.app') {
        return this.api(request, url)
      }
      if (url.origin === CLOUD_ORIGIN) {
        return cloudFetch(request)
      }
      return real(input, init)
    })
  }

  /** What Linear does when someone approves the authorize page: a code for its redirect URI. */
  approve(authorizeUrl: string, as: FakeLinearUser | 'app'): URL {
    const url = new URL(authorizeUrl)
    const params = url.searchParams
    if (params.get('client_id') !== LINEAR_ENV.LINEAR_CLIENT_ID || params.get('response_type') !== 'code') {
      throw new Error(`bad authorize URL ${authorizeUrl}`)
    }
    const actor = params.get('actor')
    if ((as === 'app') !== (actor === 'app')) {
      throw new Error(`authorize as ${as === 'app' ? 'app' : 'user'} but actor=${actor}`)
    }
    const code = randomBytes(16).toString('hex')
    const redirectUri = params.get('redirect_uri')!
    this.codes.set(code, {
      kind: as === 'app' ? 'app' : 'user',
      viewerId: as === 'app' ? this.appUser.id : as.id,
      orgId: this.org.id,
      redirectUri,
      ...(params.get('code_challenge') ? { challenge: params.get('code_challenge')! } : {})
    })
    const back = new URL(redirectUri)
    back.searchParams.set('code', code)
    back.searchParams.set('state', params.get('state')!)
    return back
  }

  /** What Linear does when someone cancels the authorize page. */
  deny(authorizeUrl: string): URL {
    const params = new URL(authorizeUrl).searchParams
    const back = new URL(params.get('redirect_uri')!)
    back.searchParams.set('error', 'access_denied')
    back.searchParams.set('state', params.get('state')!)
    return back
  }

  /** Expires every access token, so the next use refreshes. */
  expireTokens(): void {
    this.tokens.clear()
  }

  private issueOf(id: string): FakeLinearIssue | undefined {
    return this.issues.find((issue) => issue.id === id || issue.identifier === id)
  }

  private grantPair(grant: Grant) {
    const access = `lin_oauth_${randomBytes(12).toString('hex')}`
    const refresh = `lin_refresh_${randomBytes(12).toString('hex')}`
    this.tokens.set(access, grant)
    this.refreshTokens.set(refresh, grant)
    return Response.json({
      access_token: access,
      refresh_token: refresh,
      token_type: 'Bearer',
      expires_in: 86_399,
      scope: grant.kind === 'app' ? 'read write app:mentionable app:assignable' : 'read write'
    })
  }

  private async api(request: Request, url: URL): Promise<Response> {
    if (url.pathname === '/oauth/token') {
      const form = new URLSearchParams(await request.text())
      if (form.get('grant_type') === 'refresh_token') {
        const grant = this.refreshTokens.get(form.get('refresh_token') ?? '')
        if (!grant || form.get('client_secret') !== LINEAR_ENV.LINEAR_CLIENT_SECRET) {
          return Response.json({ error: 'invalid_grant' }, { status: 400 })
        }
        this.refreshTokens.delete(form.get('refresh_token')!)
        return this.grantPair(grant)
      }
      const grant = this.codes.get(form.get('code') ?? '')
      this.codes.delete(form.get('code') ?? '')
      const verifier = form.get('code_verifier')
      const pkceOk = grant?.challenge
        ? verifier !== null &&
          createHash('sha256').update(verifier).digest('base64url') === grant.challenge &&
          !form.has('client_secret')
        : form.get('client_secret') === LINEAR_ENV.LINEAR_CLIENT_SECRET
      if (!grant || !pkceOk || form.get('redirect_uri') !== grant.redirectUri) {
        return Response.json({ error: 'invalid_grant' }, { status: 400 })
      }
      return this.grantPair(grant)
    }
    if (url.pathname === '/oauth/revoke') {
      this.revoked.push(request.headers.get('authorization')?.slice(7) ?? '')
      return new Response(null, { status: 200 })
    }
    const grant = this.tokens.get(request.headers.get('authorization')?.slice(7) ?? '')
    if (!grant) {
      return Response.json(
        { errors: [{ message: 'Authentication required', extensions: { code: 'AUTHENTICATION_ERROR' } }] },
        { status: 401 }
      )
    }
    const { query, variables = {} } = (await request.json()) as {
      query: string
      variables?: Record<string, unknown>
    }
    const name = /(?:query|mutation) (\w+)/.exec(query)?.[1] ?? ''
    this.operations.push({ name, variables })
    return Response.json({ data: this.answer(name, variables, grant) })
  }

  private answer(name: string, variables: Record<string, unknown>, grant: Grant): unknown {
    switch (name) {
      case 'TopoWhoAmI': {
        const viewer = grant.kind === 'app' ? this.appUser : this.users.find((user) => user.id === grant.viewerId)!
        return {
          viewer: {
            id: viewer.id,
            name: viewer.name,
            displayName: viewer.displayName,
            email: viewer.email,
            active: viewer.active ?? true,
            admin: viewer.admin ?? false,
            guest: viewer.guest ?? false,
            app: viewer.app ?? false
          },
          organization: this.org
        }
      }
      case 'TopoMembers': {
        const filter = variables.filter as { or?: { name?: { containsIgnoreCase: string } }[] }
        const q = filter.or?.[0]?.name?.containsIgnoreCase.toLowerCase() ?? ''
        const nodes = this.users
          .filter((user) => !user.app && (user.active ?? true))
          .filter((user) => !q || user.name.toLowerCase().includes(q) || user.displayName.includes(q))
          .map((user) => ({
            id: user.id,
            name: user.name,
            displayName: user.displayName,
            avatarUrl: user.avatarUrl ?? null,
            guest: user.guest ?? false
          }))
        return { users: { nodes, pageInfo: { hasNextPage: false } } }
      }
      case 'TopoComment': {
        const input = variables.input as { id: string; issueId: string; body: string; createAsUser?: string }
        const comment = { ...input, url: `https://linear.app/${this.org.urlKey}/comment/${input.id}` }
        this.comments.push(comment)
        return { commentCreate: { success: true, comment: { id: comment.id, url: comment.url } } }
      }
      case 'TopoActivity': {
        const input = variables.input as {
          id: string
          agentSessionId: string
          content: { type: string; body: string }
        }
        this.activities.push(input)
        return { agentActivityCreate: { success: true, agentActivity: { id: input.id } } }
      }
      case 'TopoIssueProject': {
        const issue = this.issueOf(String(variables.id))
        return { issue: issue ? { project: issue.projectId ? { id: issue.projectId } : null } : null }
      }
      case 'TopoReadIssue': {
        const issue = this.issueOf(String(variables.id))
        return {
          issue: issue && {
            id: issue.id,
            identifier: issue.identifier,
            title: issue.title,
            description: issue.description ?? null,
            url: issue.url,
            createdAt: '2026-12-01T10:00:00.000Z',
            priorityLabel: 'High',
            estimate: null,
            dueDate: null,
            state: { name: 'In Progress', type: 'started' },
            team: { key: issue.team.key, name: issue.team.name },
            assignee: null,
            delegate: null,
            creator: { name: 'Dana' },
            project: null,
            cycle: null,
            labels: { nodes: [{ name: 'bug' }], pageInfo: { hasNextPage: false } },
            parent: null,
            children: { nodes: [], pageInfo: { hasNextPage: false } },
            comments: {
              nodes: this.comments
                .filter((comment) => comment.issueId === issue.id)
                .map((comment) => ({
                  id: comment.id,
                  body: comment.body,
                  createdAt: '2026-12-01T11:00:00.000Z',
                  url: comment.url,
                  user: null
                }))
            }
          }
        }
      }
      case 'TopoTeams':
        return { teams: { nodes: [{ id: 'team-eng', key: 'ENG', name: 'Engineering' }] } }
      case 'TopoProject':
        return { project: variables.id === 'project-checkout' ? { id: 'project-checkout', name: 'Checkout' } : null }
      case 'TopoProjects':
        return { projects: { nodes: [{ id: 'project-checkout', name: 'Checkout' }] } }
      case 'TopoSearch':
        return {
          searchIssues: {
            nodes: this.issues
              .filter((issue) => issue.title.toLowerCase().includes(String(variables.q).toLowerCase()))
              .map(({ id, identifier, title }) => ({ id, identifier, title }))
          }
        }
      default:
        throw new Error(`the fake Linear doesn't answer ${name}`)
    }
  }

  /** A webhook as Linear sends it: signed over the raw body, with a fresh delivery id. */
  async sendWebhook(
    payload: Record<string, unknown>,
    options: { deliveryId?: string; secret?: string; timestamp?: number } = {}
  ): Promise<Response> {
    const body = JSON.stringify({
      organizationId: this.org.id,
      createdAt: new Date().toISOString(),
      webhookId: 'webhook-1',
      webhookTimestamp: options.timestamp ?? Date.now(),
      ...payload
    })
    const signature = createHmac('sha256', options.secret ?? LINEAR_ENV.LINEAR_WEBHOOK_SECRET)
      .update(body)
      .digest('hex')
    return cloudFetch(`${CLOUD_ORIGIN}/v1/linear/webhook`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'linear-delivery': options.deliveryId ?? uuid(),
        'linear-event': String(payload.type),
        'linear-signature': signature
      },
      body
    })
  }

  /** An Issue payload's data, as Linear serializes the issue. */
  issueData(issue: FakeLinearIssue, extra: Record<string, unknown> = {}) {
    return {
      id: issue.id,
      identifier: issue.identifier,
      title: issue.title,
      description: issue.description ?? null,
      url: issue.url,
      teamId: issue.team.id,
      team: issue.team,
      projectId: issue.projectId ?? null,
      stateId: 'state-started',
      state: { id: 'state-started', name: 'In Progress', type: 'started' },
      labelIds: [],
      labels: [],
      assigneeId: null,
      ...extra
    }
  }
}
