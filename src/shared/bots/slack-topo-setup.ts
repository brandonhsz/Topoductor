// Setting up a bot in Slack where one approval of Topo serves the whole workspace (the cloud's `viaTopo`):
// what the desktop and the phone do next. Without such a workspace, all of it says today's way.
import {
  slackTeamState,
  type BotSlackResult,
  type ConnectorBotSlackAppResponse,
  type ConnectorBotSlackStateResponse,
  type ConnectorBotSlackViaTopoResponse
} from '../connector-bot-slack-contract'

type SlackTopoWorkspace = NonNullable<ConnectorBotSlackStateResponse['viaTopo']>[number]

/** Slack asks about Topo, once for the workspace. */
export type SlackTopoStep = {
  kind: 'topo'
  teamId: string
  teamName?: string
  /** Someone of theirs allowed it already, and this person hasn't been sent to Slack. */
  already: boolean
  /** Slack's page, until it is opened. */
  link: { authorizeUrl: string; expiresAt: number } | null
  /** Getting a new link. */
  busy?: true
}
/** Topo adds the bot, with nothing to press in Slack. */
export type SlackAddingStep = { kind: 'adding'; teamId: string }
/** Slack's answer to adding the bot got lost: the person looks in Slack, then Topo tries again. */
type LostStep = { kind: 'uncertain'; teamId: string }
/** Topo is allowed there, yet Slack wants this bot approved by itself, as today. */
type OwnApprovalStep = { kind: 'prepare'; teamId: string; update: false; ownApproval: true }
/** Topo is allowed there, and Slack lets it ask the admin for this bot, or did. */
export type SlackAdminStep = {
  kind: 'admin'
  teamId: string
  approval: 'needed' | 'requested' | 'denied'
  /** Check again was pressed, and the admin still hasn't answered. */
  checked?: true
  /** Desktop: the Topo account the setup began with, which it stays on. */
  sharedAccountId?: string
}

/** What was pressed on SlackAdminStep: `ask` has Slack ask the admin, `check` looks for their answer. */
export type SlackAdminPress = 'ask' | 'check'

const ADDING_POLL_MS = 3_000
// Longer than the cloud takes to add a bot, even one whose adding broke off.
const ADDING_POLL_FOR_MS = 5 * 60_000
const NO_ANSWER = 'slack_unavailable'

const ownApproval = (teamId: string): OwnApprovalStep => ({
  kind: 'prepare',
  teamId,
  update: false,
  ownApproval: true
})

/** The bot's place in that workspace, or with none named the one its setup was left in. */
export function slackTopoWorkspace(
  state: ConnectorBotSlackStateResponse,
  teamId?: string
): SlackTopoWorkspace | null {
  const found = state.viaTopo?.find((entry) => {
    const app = slackTeamState(state, entry.teamId).state
    // A bot with its own app goes on with that one, unless Topo is adding it right now.
    const open = app === 'not_created' || (app === 'created' && entry.step === 'adding')
    const left = entry.step === 'waiting' || entry.step === 'adding'
    return open && (teamId === undefined ? left : entry.teamId === teamId)
  })
  return found ?? null
}

/** Workspaces to offer: `known` ones first, then any other where Topo is allowed. */
export function slackSetupTeamIds(
  state: ConnectorBotSlackStateResponse,
  known: readonly string[]
): string[] {
  const topo = (state.viaTopo ?? []).map((entry) => entry.teamId)
  return [...new Set([...known, ...topo.filter((id) => slackTopoWorkspace(state, id))])]
}

/** Whether a bot is in Slack somewhere. `listed`: its record has an app, which it gets when the app is
 *  made, before it is in Slack; that only stands in for a state that isn't read. */
export function inAnySlackWorkspace(
  view:
    | { status: 'ready'; slack: ConnectorBotSlackStateResponse }
    | { status: 'loading' | 'failed' },
  listed: boolean
): boolean {
  return view.status === 'ready'
    ? [view.slack, ...(view.slack.teams ?? [])].some((team) => team.state === 'installed')
    : listed
}

/** Where a setup opened now begins; null: today's way. */
export function slackTopoStart(
  state: ConnectorBotSlackStateResponse,
  teamId: string
): SlackTopoStep | SlackAddingStep | LostStep | null {
  // While Topo still adds the bot it reads the same way, so only once that ended.
  const ended = state.viaTopo?.some((entry) => entry.teamId === teamId && entry.step === 'ready')
  // grant_expired: the same, for someone who never needed a token.
  if (ended && ['uncertain', 'grant_expired'].includes(slackTeamState(state, teamId).state)) {
    return { kind: 'uncertain', teamId }
  }
  const topo = slackTopoWorkspace(state, teamId)
  if (!topo) {
    return null
  }
  const { teamId: id, teamName, step } = topo
  return step === 'ready' || step === 'adding'
    ? { kind: 'adding', teamId: id }
    : { kind: 'topo', teamId: id, teamName, already: step === 'allow', link: null }
}

/** What a setup waiting for Topo's approval shows on the newest state; adding: send it again. */
export function slackTopoShown(
  step: SlackTopoStep,
  state: ConnectorBotSlackStateResponse | null
): SlackTopoStep | SlackAddingStep | LostStep {
  const created = state !== null && slackTeamState(state, step.teamId).state === 'created'
  // A bot with an app gets a link when Topo's approval is gone: it stays until it is used.
  if (!state || step.busy || (step.link && created)) {
    return step
  }
  const next = slackTopoStart(state, step.teamId)
  if (next && next.kind !== 'topo') {
    return next
  }
  const place = state.viaTopo?.find((entry) => entry.teamId === step.teamId)?.step
  return created && place !== 'waiting' && place !== 'allow'
    ? { kind: 'adding', teamId: step.teamId }
    : step
}

/** A refusal's reason that is Topo's own limit on bots it adds; connecting only this one still works. */
export function slackTopoLimit(reason: string | undefined): boolean {
  return reason === 'too_many_new_bots' || reason === 'too_many_bots'
}

/** Sends a setup until it settles: again while Topo adds this bot, or another one before it. The next
 *  step, or today's link to open; null once `current` says nobody waits for it. */
export async function settleSlackSetup(
  teamId: string,
  send: () => Promise<BotSlackResult<ConnectorBotSlackViaTopoResponse>>,
  /** `unasked`: nobody pressed, so a link is not opened. */
  options: {
    current: () => boolean
    onAdding: () => void
    unasked?: true
    press?: SlackAdminPress
  }
): Promise<
  | { step: SlackTopoStep | OwnApprovalStep | { kind: 'installed'; teamId: string } }
  | { step: SlackAdminStep }
  | { app: ConnectorBotSlackAppResponse }
  | Extract<BotSlackResult<never>, { ok: false }>
  | null
> {
  const until = Date.now() + ADDING_POLL_FOR_MS
  while (options.current()) {
    const result = await send()
    if (!options.current()) {
      return null
    }
    if (!result.ok) {
      return result
    }
    const { value } = result
    if (!('state' in value)) {
      if (value.adminApproval) {
        const approval = value.adminApproval
        const checked = options.press === 'check' && approval === 'requested'
        return { step: { kind: 'admin', teamId, approval, ...(checked ? { checked } : {}) } }
      }
      return options.unasked ? { step: ownApproval(teamId) } : { app: value }
    }
    if (value.state === 'installed') {
      return { step: { kind: 'installed', teamId } }
    }
    if (value.state === 'allow') {
      return { step: { kind: 'topo', teamId, already: false, link: value } }
    }
    if (Date.now() >= until) {
      return { ok: false, error: NO_ANSWER }
    }
    options.onAdding()
    await new Promise((resolve) => setTimeout(resolve, ADDING_POLL_MS))
  }
  return null
}
