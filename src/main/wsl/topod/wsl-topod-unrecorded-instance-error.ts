import {
  wslHostUnrecordedServerText,
  type WslHostCodedText
} from '#shared/remote-runtime/wsl-hosts/wsl-host-failure-copy'
import type { WslHostFailedStep } from '#shared/remote-runtime/wsl-hosts/wsl-host-failure-reason'
import { noteWslHostFailedStep } from '../host-lifecycle/wsl-host-failure-note'

const UNRECORDED_TOPOD_CODE = 'wsl_topod_unrecorded_instance_unverifiable'

export type WslTopodAdoptionStep = Extract<WslHostFailedStep, `adopt_${string}`>

const PASSING_STEPS: ReadonlySet<WslTopodAdoptionStep> = new Set([
  'adopt_record_changed',
  'adopt_pending',
  'adopt_server_changed',
  'adopt_locked'
])

export class WslTopodUnrecordedInstanceError extends Error {
  readonly code = UNRECORDED_TOPOD_CODE
  readonly coded: WslHostCodedText
  constructor(distro: string, step: WslTopodAdoptionStep, detail: string) {
    const coded = wslHostUnrecordedServerText(distro, PASSING_STEPS.has(step))
    super(coded.text)
    this.name = 'WslTopodUnrecordedInstanceError'
    this.coded = coded
    noteWslHostFailedStep(this, step)
    console.warn(`[wsl-topod] ${distro}: ${detail}`)
  }
}
