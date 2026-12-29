// Which screen a setup waiting for Topo's approval gets. "You only do this once" must never be told to
// someone who approves Topo again, a Cancel in Slack reaches Topo only as `adding`, and a second approval
// at the same time ends the first one's link.
import { expect, it } from 'vitest'
import type { ConnectorBotSlackStateResponse } from '../connector-bot-slack-contract'
import {
  onePressAtATime,
  settleSlackSetup,
  slackTopoOpened,
  slackTopoShown,
  slackTopoStart
} from './slack-topo-setup'

type Place = NonNullable<ConnectorBotSlackStateResponse['viaTopo']>[number]
const link = { authorizeUrl: 'https://slack.example/authorize', expiresAt: 1_900_000_000_000 }
const slack = (...viaTopo: Place[]): ConnectorBotSlackStateResponse => ({
  state: 'not_created',
  teams: [],
  viaTopo
})
const waiting = slack({ teamId: 'T1', step: 'waiting' })

async function asked(before: ConnectorBotSlackStateResponse | null, unasked?: true) {
  const result = await settleSlackSetup(
    'T1',
    async () => ({ ok: true, value: { state: 'allow', ...link } }),
    { before, unasked, current: () => true, onAdding: () => {} }
  )
  if (!result || !('step' in result) || result.step.kind !== 'topo') {
    throw new Error('expected the step for Topo’s approval')
  }
  return result.step
}

it('says "only once" only while Topo is in none of their workspaces', async () => {
  const first = await asked({ state: 'not_created' })
  expect(first.screen).toBe('first')
  expect(slackTopoShown(first, waiting)).toBe(first)
  const elsewhere = slack({ teamId: 'T1', step: 'waiting' }, { teamId: 'T2', step: 'ready' })
  expect(slackTopoShown(first, elsewhere)).toEqual({ ...first, screen: 'unopened' })
  for (const before of [
    null,
    waiting,
    slack({ teamId: 'T1', step: 'allow' }),
    slack({ teamId: 'T1', step: 'ready' }),
    slack({ teamId: 'T2', step: 'ready' })
  ]) {
    expect((await asked(before)).screen).toBe('unopened')
  }
})

it('says once that an approval was cancelled, also when the newest state isn’t read', async () => {
  const cancelled = slack({ teamId: 'T1', step: 'adding' })
  const declined = await asked(cancelled, true)
  expect(declined.screen).toBe('declined')
  // `adding` here would ask for another link, again and again.
  expect(slackTopoShown(declined, cancelled)).toBe(declined)
  expect((await asked(slack({ teamId: 'T1', step: 'ready' }), true)).screen).toBe('unopened')
})

it('waits for Slack only once its page was opened', async () => {
  const first = await asked({ state: 'not_created' })
  expect(slackTopoOpened(first, false)).toBe(first)
  expect(slackTopoOpened(first, true)).toMatchObject({ screen: 'waiting', link: null })
  expect(slackTopoStart(waiting, 'T1')).toMatchObject({ screen: 'unopened', link: null })
})

it('starts no second approval while one is under way', async () => {
  const press = onePressAtATime()
  const started: string[] = []
  const start = (name: string) => press(async () => void started.push(name))
  await Promise.all([start('continue'), start('continue again'), start('connect only')])
  await start('later')
  expect(started).toEqual(['continue', 'later'])
})
