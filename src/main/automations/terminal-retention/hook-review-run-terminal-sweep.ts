import type {
  AutomationDispatchResult,
  AutomationRun
} from '../../../shared/automations/history/automation-run'
import type { closeEarlierHookReviewRunTerminals } from './hook-review-blocked-run-terminals'

type SweepDeps = Omit<
  Parameters<typeof closeEarlierHookReviewRunTerminals>[0],
  'markDispatchResult'
> & {
  service: { markDispatchResult: (result: AutomationDispatchResult) => Promise<AutomationRun> }
}

/** Fire-and-forget; a failure only leaves an extra stuck tab open. */
export function sweepEarlierHookReviewRunTerminals(deps: SweepDeps, latest: AutomationRun): void {
  const { service, ...rest } = deps
  const markDispatchResult = service.markDispatchResult.bind(service)
  void import('./hook-review-blocked-run-terminals')
    .then(({ closeEarlierHookReviewRunTerminals }) =>
      closeEarlierHookReviewRunTerminals({ ...rest, markDispatchResult }, latest)
    )
    .catch((error: unknown) => {
      console.warn('[automations] hook-review tab cleanup failed:', error)
    })
}
