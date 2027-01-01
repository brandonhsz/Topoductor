// Setting up a bot in Slack where one approval of Topo serves the whole workspace (the cloud's `viaTopo`):
// what the desktop and the phone do next. Without such a workspace, the bot needs its own approval in Slack.
import {
  slackTeamState,
  type BotSlackResult,
  type ConnectorBotSlackAppResponse,
  type ConnectorBotSlackStateResponse,
  type ConnectorBotSlackViaTopoResponse
} from '../connector-bot-slack-contract'

type SlackTopoWorkspace = NonNullable<ConnectorBotSlackStateResponse['viaTopo']>[number]

/**
 * What a setup waiting for Topo's approval says:
 * - first: nobody approved Topo yet, and Slack's page is still to open.
 * - already: someone of theirs allowed it, and this person hasn't been sent to Slack.
 * - waiting: Slack's page was opened.
 * - declined: it ended without an approval.
 * - unopened: Slack's page is still to open for any other reason, or nothing here says it was opened.
 */
type SlackTopoScreen = 'first' | 'already' | 'waiting' | 'declined' | 'unopened'

/** Slack asks about Topo, once for the workspace. */
export type SlackTopoStep = {
  kind: 'topo'
  teamId: string
  teamName?: string
  screen: SlackTopoScreen
  /** Slack's page, until it is opened. */
  link: { authorizeUrl: string; expiresAt: number } | null
  /** Getting a new link. */
  busy?: true
}
/** Topo adds the bot, with nothing to press in Slack. */
export type SlackAddingStep = { kind: 'adding'; teamId: string }
/** Slack's answer to adding the bot got lost: the person looks in Slack, then Topo tries again. */
type LostStep = { kind: 'uncertain'; teamId: string }
/** Topo is allowed there, yet Slack wants this bot approved by itself. */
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
const REFUSED = 'slack_refused'

/** "Only once" holds while Topo is in none of their workspaces, but for this one's open link. */
const screenNow = (
  screen: SlackTopoScreen,
  state: ConnectorBotSlackStateResponse,
  teamId: string
): SlackTopoScreen =>
  screen === 'first' &&
  state.viaTopo?.some((entry) => entry.teamId !== teamId || entry.step !== 'waiting')
    ? 'unopened'
    : screen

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

/** Where a setup opened now begins; null: no Topo step to resume there, so the caller goes by the bot's own state in Slack. */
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
  if (step === 'ready' || step === 'adding') {
    return { kind: 'adding', teamId: id }
  }
  // The cloud says `waiting` whether Slack's page was opened or not.
  const screen = step === 'allow' ? 'already' : 'unopened'
  return { kind: 'topo', teamId: id, teamName, screen, link: null }
}

/** Slack's answer to a setup was a page to approve Topo on: what to say before it opens. */
function slackTopoLinkScreen(
  teamId: string,
  { before, topo, unasked }: Pick<SettleOptions, 'before' | 'topo' | 'unasked'>
): SlackTopoScreen {
  if (topo || !before) {
    return topo?.screen ?? 'unopened'
  }
  const place = before.viaTopo?.find((entry) => entry.teamId === teamId)?.step
  if (unasked) {
    // The cloud says a cancelled approval as `adding`, so that Topo asks again.
    return place === 'adding' ? 'declined' : 'unopened'
  }
  return place === undefined && slackTeamState(before, teamId).state === 'not_created'
    ? screenNow('first', before, teamId)
    : 'unopened'
}

/** The step once Slack's page was asked for; one that didn't open keeps its link, to press again. */
export function slackTopoOpened(step: SlackTopoStep, opened: boolean): SlackTopoStep {
  return opened
    ? { ...step, screen: 'waiting', link: null }
    : step.screen === 'waiting'
      ? { ...step, screen: 'unopened' }
      : step
}

/** Presses in one open setup: while one is under way, another does nothing. */
export function onePressAtATime(): (press: () => Promise<void>) => Promise<void> {
  let busy = false
  return async (press) => {
    if (busy) {
      return
    }
    busy = true
    try {
      await press()
    } finally {
      busy = false
    }
  }
}

/** What a setup waiting for Topo's approval shows on the newest state; adding: send it again. */
export function slackTopoShown(
  from: SlackTopoStep,
  state: ConnectorBotSlackStateResponse | null
): SlackTopoStep | SlackAddingStep | LostStep {
  const screen = state ? screenNow(from.screen, state, from.teamId) : from.screen
  const step = screen === from.screen ? from : { ...from, screen }
  const created = state !== null && slackTeamState(state, step.teamId).state === 'created'
  // A bot with an app gets a link when Topo's approval is gone: it stays until it is used.
  if (!state || step.busy || (step.link && created)) {
    return step
  }
  const place = state.viaTopo?.find((entry) => entry.teamId === step.teamId)?.step
  if (step.link && place === 'adding') {
    // A read from before the link: asking again would only get another one.
    return step
  }
  const next = slackTopoStart(state, step.teamId)
  if (next && next.kind !== 'topo') {
    return next
  }
  return created && place !== 'waiting' && place !== 'allow'
    ? { kind: 'adding', teamId: step.teamId }
    : step
}

/** A refusal's reason: the workspace has as many apps as its Slack plan allows. */
export const SLACK_APP_LIMIT = 'app_limit'

/** A refusal's reason that is Topo's own limit on bots it adds; connecting only this one still works. */
export function slackTopoLimit(reason: string | undefined): boolean {
  return reason === 'too_many_new_bots' || reason === 'too_many_bots'
}

/** Whether a refusal with this reason offers to connect only this bot. */
export const slackOffersOnly = (reason: string | undefined): boolean =>
  reason === SLACK_APP_LIMIT || slackTopoLimit(reason)

type SettleOptions = {
  /** The bot's Slack as last read before this setup; null: not read. */
  before: ConnectorBotSlackStateResponse | null
  /** The step whose button was pressed. */
  topo?: SlackTopoStep
  current: () => boolean
  onAdding: () => void
  /** Nobody pressed, so a link is not opened. */
  unasked?: true
  press?: SlackAdminPress
}

/** Sends a setup until it settles: again while Topo adds this bot, or another one before it. The next
 *  step, or today's link to open; null once `current` says nobody waits for it. */
export async function settleSlackSetup(
  teamId: string,
  send: () => Promise<BotSlackResult<ConnectorBotSlackViaTopoResponse>>,
  options: SettleOptions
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
      if (value.appLimit) {
        return { ok: false, error: REFUSED, detail: SLACK_APP_LIMIT }
      }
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
      const screen = slackTopoLinkScreen(teamId, options)
      const teamName = options.topo?.teamName
      return { step: { kind: 'topo', teamId, teamName, screen, link: value } }
    }
    if (Date.now() >= until) {
      return { ok: false, error: NO_ANSWER }
    }
    options.onAdding()
    await new Promise((resolve) => setTimeout(resolve, ADDING_POLL_MS))
  }
  return null
}
