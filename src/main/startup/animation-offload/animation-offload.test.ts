import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as Offload from './animation-offload'
import type * as LaunchState from './animation-offload-launch-state'

const electron = vi.hoisted(() => ({ userData: '', version: '1.0.0' }))
vi.mock('electron', () => ({
  app: { getPath: () => electron.userData, getVersion: () => electron.version }
}))
vi.mock('../../updater/rollout/rollout-flags', () => ({
  latestRolloutConfig: () => null,
  loadCachedRolloutConfig: async () => {},
  resolveRolloutFlag: () => !killSwitched,
  rolloutInstallId: () => null
}))
let killSwitched = false

type Launch = typeof Offload & typeof LaunchState
const ON = { experimentalAnimationOffload: true }

function switchToProfile(activeProfileId: string): void {
  const index = { activeProfileId, profiles: [{ id: 'work' }, { id: 'home' }] }
  writeFileSync(join(electron.userData, 'topo-profile-index.json'), JSON.stringify(index))
}

/** Every launch is a new process, so module state starts over. */
async function launch(): Promise<Launch> {
  vi.resetModules()
  return {
    ...(await import('./animation-offload')),
    ...(await import('./animation-offload-launch-state'))
  }
}

describe('animation offload', () => {
  beforeEach(() => {
    electron.userData = mkdtempSync(join(tmpdir(), 'topo-animation-offload-'))
    electron.version = '1.0.0'
    killSwitched = false
    switchToProfile('work')
    vi.stubEnv('TOPO_ANIMATION_OFFLOAD', undefined)
    Object.defineProperty(process.versions, 'compositorAnimationOffload', {
      value: '1',
      configurable: true
    })
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    Reflect.deleteProperty(process.versions, 'compositorAnimationOffload')
    rmSync(electron.userData, { recursive: true, force: true })
  })

  it('applies the setting from the next launch on', async () => {
    let topo = await launch()
    expect(topo.animationOffloadChromiumFeatures()).toEqual([])
    await topo.syncAnimationOffloadMarker('work', ON)
    expect(topo.animationOffloadState()).toBe('off')

    topo = await launch()
    expect(topo.animationOffloadChromiumFeatures()).toEqual(['CompositorAnimationOffload'])
    expect(topo.animationOffloadState()).toBe('active')
  })

  it('never asks stock Electron for the feature', async () => {
    await (await launch()).syncAnimationOffloadMarker('work', ON)
    Reflect.deleteProperty(process.versions, 'compositorAnimationOffload')
    const topo = await launch()
    expect(topo.animationOffloadChromiumFeatures()).toEqual([])
    expect(topo.animationOffloadState()).toBe('unsupported')
  })

  it('pauses after repeated GPU crashes until an update or a retry', async () => {
    await (await launch()).syncAnimationOffloadMarker('work', ON)
    let topo = await launch()
    topo.animationOffloadChromiumFeatures()
    await topo.noteGpuCrashForAnimationOffload()
    expect((await topo.readAnimationOffloadStatus()).pausedAfterCrash).toBe(false)
    await topo.noteGpuCrashForAnimationOffload()

    topo = await launch()
    expect(topo.animationOffloadChromiumFeatures()).toEqual([])
    expect(topo.animationOffloadState()).toBe('paused')
    // The regular sync at startup must not undo it.
    await topo.syncAnimationOffloadMarker('work', ON)
    electron.version = '1.0.1'
    expect((await launch()).animationOffloadChromiumFeatures()).toHaveLength(1)

    electron.version = '1.0.0'
    await topo.syncAnimationOffloadMarker('work', ON, { clearPause: true })
    expect((await launch()).animationOffloadChromiumFeatures()).toHaveLength(1)
  })

  it('keeps the choices of profiles apart', async () => {
    await (await launch()).syncAnimationOffloadMarker('work', ON)
    switchToProfile('home')
    const topo = await launch()
    expect(topo.animationOffloadChromiumFeatures()).toEqual([])
    await topo.syncAnimationOffloadMarker('home', { experimentalAnimationOffload: false })
    switchToProfile('work')
    expect((await launch()).animationOffloadChromiumFeatures()).toHaveLength(1)
  })

  it('takes the blame for a burst of GPU crashes only while it is active', async () => {
    let topo = await launch()
    topo.animationOffloadChromiumFeatures()
    expect(await topo.pauseAnimationOffloadForGpuCrashBurst()).toBe(false)
    await topo.syncAnimationOffloadMarker('work', ON)

    topo = await launch()
    topo.animationOffloadChromiumFeatures()
    expect(await topo.pauseAnimationOffloadForGpuCrashBurst()).toBe(true)

    // Without it, the next burst has to lead to software rendering.
    topo = await launch()
    topo.animationOffloadChromiumFeatures()
    expect(topo.animationOffloadState()).toBe('paused')
    expect(await topo.pauseAnimationOffloadForGpuCrashBurst()).toBe(false)

    vi.stubEnv('TOPO_ANIMATION_OFFLOAD', '1')
    topo = await launch()
    topo.animationOffloadChromiumFeatures()
    expect(topo.animationOffloadState()).toBe('active')
    expect(await topo.pauseAnimationOffloadForGpuCrashBurst()).toBe(false)
  })

  it('turns off for everyone with the kill switch', async () => {
    killSwitched = true
    await (await launch()).syncAnimationOffloadMarker('work', ON)
    expect((await launch()).animationOffloadChromiumFeatures()).toEqual([])
  })

  it('turns off for profiles that are not open with the kill switch', async () => {
    const topo = await launch()
    await topo.syncAnimationOffloadMarker('home', ON)
    await topo.syncAnimationOffloadMarker('work', ON)
    killSwitched = true
    await topo.syncAnimationOffloadMarker('work', ON)
    switchToProfile('home')
    expect((await launch()).animationOffloadChromiumFeatures()).toEqual([])
  })

  it('saves a pause at the next crash if the first try failed', async () => {
    let topo = await launch()
    await topo.syncAnimationOffloadMarker('work', ON)
    topo = await launch()
    topo.animationOffloadChromiumFeatures()
    const { userData } = electron
    electron.userData = join(userData, 'topo-profile-index.json', 'not-a-folder')
    expect(await topo.pauseAnimationOffloadForGpuCrashBurst()).toBe(false)
    electron.userData = userData
    expect(await topo.pauseAnimationOffloadForGpuCrashBurst()).toBe(true)
    expect((await launch()).animationOffloadChromiumFeatures()).toEqual([])
  })

  it('stays off when the saved choice is unreadable', async () => {
    writeFileSync(
      join(electron.userData, 'animation-offload.json'),
      '{"schemeVersion":1,"enabledProfiles":["work"'
    )
    expect((await launch()).animationOffloadChromiumFeatures()).toEqual([])
  })
})
