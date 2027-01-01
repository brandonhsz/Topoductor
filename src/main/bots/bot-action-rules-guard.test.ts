import { describe, expect, it } from 'vitest'
import {
  botActionCommandDecision,
  botActionToolDecision,
  commandActionKinds
} from './bot-action-rules-guard'

describe('commandActionKinds', () => {
  it.each([
    ['gh pr merge 41 --squash', ['merge']],
    ['gh api -X PUT repos/acme/web/pulls/41/merge', ['merge']],
    ['gh pr review 41 --approve', ['review']],
    ['gh pr review 41 -r -b "needs tests"', ['review']],
    ['gh issue close 12', ['close']],
    ['gh pr close 41 --comment "dup"', ['close']],
    ['git push --force origin fix', ['forcePush']],
    ['git push -fu origin fix', ['forcePush']],
    ['git push origin +fix', ['forcePush']],
    ['"${TOPO_CLI_COMMAND:-topo}" bot reply --text "done"', ['post']],
    ['topo slack post --ref C1 --text hi', ['post']],
    ['gh issue comment 12 --body "on it"', ['post']],
    ['topo gmail send gmail:draft:r-1', ['send']],
    ['"${TOPO_CLI_COMMAND:-topo}" calendar respond ev-1 --accept', ['send']],
    [`bash -c 'cd web && gh pr merge 41'`, ['merge']],
    ['git status && gh pr merge 41', ['merge']]
  ])('reads %s', (command, kinds) => {
    expect(commandActionKinds(command)).toEqual(kinds)
  })

  it.each([
    'gh pr view 41',
    'gh pr review 41 --comment -b "looks fine"',
    'git push origin fix',
    'git push --set-upstream origin fix',
    'topo slack read --ref C1',
    'gh issue list',
    'topo gmail draft --to a@b.c --subject hi',
    'topo calendar list'
  ])('takes no held-back action in %s', (command) => {
    expect(commandActionKinds(command)).toEqual([])
  })
})

describe('botActionCommandDecision', () => {
  it('leaves everything to the permission mode when no rule holds it back', () => {
    expect(botActionCommandDecision(undefined, 'gh pr merge 41')).toBeNull()
  })

  it('refuses a never and asks for an ask, never before ask', () => {
    expect(botActionCommandDecision({ merge: 'never' }, 'gh pr merge 41')?.decision).toBe('deny')
    expect(botActionCommandDecision({ merge: 'ask' }, 'gh pr merge 41')?.decision).toBe('ask')
    expect(
      botActionCommandDecision({ merge: 'ask', close: 'never' }, 'gh pr merge 1; gh issue close 2')
        ?.decision
    ).toBe('deny')
  })

  it('answers only shell tools', () => {
    expect(botActionToolDecision({ merge: 'never' }, 'Read', { command: 'gh pr merge' })).toBeNull()
    expect(
      botActionToolDecision({ merge: 'never' }, 'Bash', { command: 'gh pr merge 4' })?.decision
    ).toBe('deny')
  })
})
