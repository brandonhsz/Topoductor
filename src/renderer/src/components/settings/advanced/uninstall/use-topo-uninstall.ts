import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type {
  TopoUninstallFinishAction,
  TopoUninstallPlan,
  TopoUninstallRunStepArgs,
  TopoUninstallStep
} from '../../../../../../shared/uninstall/topo-uninstall-types'
import { useMountedRef } from '@/hooks/useMountedRef'
import { translate } from '@/i18n/i18n'
import {
  markTopoUninstallStepFailed,
  mergeTopoUninstallStepResult,
  runTopoUninstallSteps,
  shouldRemoveHookScriptsAfterAgentRetry
} from './topo-uninstall-plan-state'

export type TopoUninstallPhase = 'idle' | 'running' | 'done'

export type TopoUninstallModel = {
  plan: TopoUninstallPlan | null
  loadFailed: boolean
  phase: TopoUninstallPhase
  runningStep: TopoUninstallStep | null
  /** `step` or `step:id` keys with a retry in flight. */
  retrying: ReadonlySet<string>
  start: () => void
  retry: (args: TopoUninstallRunStepArgs) => void
  reload: () => void
  finish: (action: TopoUninstallFinishAction) => void
}

export function topoUninstallRetryKey(step: TopoUninstallStep, id?: string): string {
  return id ? `${step}:${id}` : step
}

const failureDetail = (): string =>
  translate('settings.uninstall.stepFailed', 'Topo could not finish this step.')

/** Loads the plan on mount (the collapsed summary names every part) and drives the step runner. */
export function useTopoUninstall(): TopoUninstallModel {
  const mountedRef = useMountedRef()
  const [plan, setPlan] = useState<TopoUninstallPlan | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [phase, setPhase] = useState<TopoUninstallPhase>('idle')
  const [runningStep, setRunningStep] = useState<TopoUninstallStep | null>(null)
  const [retrying, setRetrying] = useState<ReadonlySet<string>>(() => new Set())
  const planRef = useRef<TopoUninstallPlan | null>(null)

  const applyPlan = useCallback((next: TopoUninstallPlan): void => {
    planRef.current = next
    setPlan(next)
  }, [])

  const reload = useCallback((): void => {
    setLoadFailed(false)
    window.api.topoUninstall.getPlan().then(
      (next) => {
        if (mountedRef.current) {
          applyPlan(next)
        }
      },
      (error) => {
        console.error('[uninstall] failed to read the uninstall plan:', error)
        if (mountedRef.current) {
          setLoadFailed(true)
        }
      }
    )
  }, [applyPlan, mountedRef])

  useEffect(() => {
    reload()
  }, [reload])

  const start = useCallback((): void => {
    const initial = planRef.current
    if (!initial || phase !== 'idle') {
      return
    }
    setPhase('running')
    void runTopoUninstallSteps(
      initial,
      (args) => window.api.topoUninstall.runStep(args),
      failureDetail(),
      (next, step) => {
        if (mountedRef.current) {
          applyPlan(next)
          setRunningStep(step)
        }
      }
    ).then(() => {
      if (mountedRef.current) {
        setPhase('done')
      }
    })
  }, [applyPlan, mountedRef, phase])

  const retry = useCallback(
    (args: TopoUninstallRunStepArgs): void => {
      const run = (stepArgs: TopoUninstallRunStepArgs): void => {
        const keys = stepArgs.only?.map((id) => topoUninstallRetryKey(stepArgs.step, id)) ?? [
          topoUninstallRetryKey(stepArgs.step)
        ]
        setRetrying((prev) => new Set([...prev, ...keys]))
        const fold = (update: (current: TopoUninstallPlan) => TopoUninstallPlan): void => {
          if (mountedRef.current && planRef.current) {
            // Into the latest plan, since retries can finish out of order.
            applyPlan(update(planRef.current))
          }
        }
        window.api.topoUninstall
          .runStep(stepArgs)
          .then(
            (next) => {
              fold((current) => mergeTopoUninstallStepResult(current, next, stepArgs))
              // The run kept the scripts for the agent that failed; now nothing uses them.
              if (
                stepArgs.step === 'agent-hooks' &&
                mountedRef.current &&
                planRef.current &&
                shouldRemoveHookScriptsAfterAgentRetry(planRef.current)
              ) {
                run({ step: 'hook-scripts' })
              }
            },
            (error) => {
              console.error(`[uninstall] retry of ${stepArgs.step} failed:`, error)
              fold((current) => markTopoUninstallStepFailed(current, stepArgs, failureDetail()))
            }
          )
          .finally(() => {
            if (mountedRef.current) {
              setRetrying((prev) => new Set([...prev].filter((key) => !keys.includes(key))))
            }
          })
      }
      run(args)
    },
    [applyPlan, mountedRef]
  )

  const finish = useCallback((action: TopoUninstallFinishAction): void => {
    window.api.topoUninstall.finish(action).catch((error) => {
      console.error(`[uninstall] finish(${action}) failed:`, error)
      toast.error(translate('settings.uninstall.finishFailed', 'Topo could not do that.'))
    })
  }, [])

  return { plan, loadFailed, phase, runningStep, retrying, start, retry, reload, finish }
}
