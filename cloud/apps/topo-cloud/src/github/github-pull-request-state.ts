// A followed pull request's state (ci_passed, ci_finished, pr_conflicted): read from GitHub only for a
// pull request some rule names with subject=, when a check ends on its head or it or its base moves.
import { setTimeout as sleep } from 'node:timers/promises'
import { githubCall, githubRequest, installationToken } from './github-api'
import type { GitHubAppConfig } from './github-app-config'
import {
  FAILING_CONCLUSIONS,
  PASSING_CONCLUSIONS,
  type GitHubStateSignal,
  type GitHubTriggerSignal
} from './github-webhook-signals'
import { followedPullRequests, type GitHubRuleHost } from './github-trigger-routing'
import type { GitHubRepoRef } from './github-threads'

const CI_EVENTS = ['ci_passed', 'ci_finished']
const CONFLICT_EVENTS = ['pr_conflicted']
// Pull requests one webhook reads, at most: a function answers GitHub within its 10 seconds.
const MAX_READS = 10

type PullRequest = {
  number: number
  state: string
  title: string
  html_url: string
  mergeable: boolean | null
  user: { id: number; login: string }
  head: { sha: string; ref: string }
  base: { sha: string; ref: string }
}

type CheckRuns = { check_runs: { name: string; status: string; conclusion: string | null }[] }
type CombinedStatus = { statuses: { context: string; state: string }[] }

/** Each check and commit status on a commit, as passed, failed (with how) or still running. */
export async function commitChecks(
  config: GitHubAppConfig,
  token: string,
  repo: GitHubRepoRef,
  sha: string
): Promise<{ total: number; running: boolean; failed: string[] }> {
  const [runs, status] = await Promise.all([
    githubCall<CheckRuns>(
      config,
      token,
      'GET',
      `/repos/${repo.fullName}/commits/${sha}/check-runs?per_page=100`
    ),
    githubCall<CombinedStatus>(
      config,
      token,
      'GET',
      `/repos/${repo.fullName}/commits/${sha}/status`
    )
  ])
  const failed: string[] = []
  let running = false
  for (const run of runs.check_runs) {
    if (run.status !== 'completed') {
      running = true
    } else if (!PASSING_CONCLUSIONS.has(run.conclusion ?? '')) {
      failed.push(`${run.name}: ${run.conclusion ?? 'unknown'}`)
    }
  }
  for (const entry of status.statuses) {
    if (entry.state === 'pending') {
      running = true
    } else if (FAILING_CONCLUSIONS.has(entry.state)) {
      failed.push(`${entry.context}: ${entry.state}`)
    }
  }
  return { total: runs.check_runs.length + status.statuses.length, running, failed }
}

// GitHub works mergeability out after a change; it is asked again briefly while it says null.
async function readPull(
  config: GitHubAppConfig,
  token: string,
  repo: GitHubRepoRef,
  number: number,
  waitForMergeable: boolean
): Promise<PullRequest | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const answer = await githubRequest<PullRequest>(
      config,
      token,
      'GET',
      `/repos/${repo.fullName}/pulls/${number}`
    )
    if (!answer.ok) {
      return null
    }
    if (!waitForMergeable || answer.json.mergeable !== null || attempt === 2) {
      return answer.json
    }
    await sleep(1_500)
  }
  return null
}

function stateSignal(
  event: string,
  key: string,
  repo: GitHubRepoRef,
  pull: PullRequest,
  text: string,
  occurredAt: number
): GitHubTriggerSignal {
  return {
    event,
    key,
    repo,
    subject: { number: pull.number, kind: 'pull_request', title: pull.title, url: pull.html_url },
    actorId: String(pull.user.id),
    actorLogin: pull.user.login,
    occurredAt,
    url: pull.html_url,
    text
  }
}

/** The state events these changes make for pull requests the hosts' rules follow. */
export async function pullRequestStateSignals(
  config: GitHubAppConfig,
  hosts: readonly GitHubRuleHost[],
  states: readonly GitHubStateSignal[]
): Promise<GitHubTriggerSignal[]> {
  const signals: GitHubTriggerSignal[] = []
  let reads = 0
  for (const state of states) {
    const ciWanted = new Set(followedPullRequests(hosts, state.repo, CI_EVENTS))
    const conflictWanted = new Set(followedPullRequests(hosts, state.repo, CONFLICT_EVENTS))
    const candidates =
      state.kind === 'ci'
        ? [...new Set([...ciWanted, ...conflictWanted])]
        : state.kind === 'pr_changed'
          ? conflictWanted.has(state.number)
            ? [state.number]
            : []
          : [...conflictWanted]
    if (candidates.length === 0) {
      continue
    }
    const token = await installationToken(config, state.repo.installationId)
    for (const number of candidates) {
      if (reads++ >= MAX_READS) {
        return signals
      }
      const pull = await readPull(config, token, state.repo, number, conflictWanted.has(number))
      if (!pull || pull.state !== 'open') {
        continue
      }
      if (state.kind === 'ci' && pull.head.sha !== state.sha) {
        continue
      }
      if (state.kind === 'base_moved' && pull.base.ref !== state.baseRef) {
        continue
      }
      const at = `${state.repo.repoId}#${pull.number}@${pull.head.sha}`
      if (state.kind === 'ci' && ciWanted.has(number)) {
        const checks = await commitChecks(config, token, state.repo, pull.head.sha)
        if (checks.total > 0 && !checks.running) {
          const passed = checks.failed.length === 0
          signals.push(
            stateSignal(
              'ci_finished',
              `ci_finished:${at}`,
              state.repo,
              pull,
              passed
                ? 'result=passed'
                : ['result=failed', ...checks.failed.map((line) => `- ${line}`)].join('\n'),
              state.occurredAt
            )
          )
          if (passed) {
            signals.push(
              stateSignal(
                'ci_passed',
                `ci_passed:${at}`,
                state.repo,
                pull,
                `${pull.title}: every check passed`,
                state.occurredAt
              )
            )
          }
        }
      }
      if (conflictWanted.has(number) && pull.mergeable === false) {
        signals.push(
          stateSignal(
            'pr_conflicted',
            `pr_conflicted:${at}:${pull.base.sha}`,
            state.repo,
            pull,
            `${pull.title}: conflicts with ${pull.base.ref}`,
            state.occurredAt
          )
        )
      }
    }
  }
  return signals
}
