import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SERVE_COMMIT_DEADLINE_MS } from '../../../../shared/remote-runtime/serve-supervisor/serve-bundle-coordination'
import { openWindowsServeInstallPark } from './serve-windows-install-park'

describe('Windows serve install park', () => {
  let root: string
  let lock: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'topo-serve-park-'))
    mkdirSync(join(root, 'Topo'))
    lock = join(root, 'Topo', 'install.lock')
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))
  const holds = (ageMs = 0): boolean | undefined =>
    openWindowsServeInstallPark({
      platform: 'win32',
      env: { LOCALAPPDATA: root },
      now: () => statSync(lock).mtimeMs + ageMs
    })?.holds()

  it('holds only for a live installer inside its deadline', () => {
    expect(
      openWindowsServeInstallPark({
        platform: 'win32',
        env: { LOCALAPPDATA: root },
        now: () => 0
      })?.holds()
    ).toBe(false)
    writeFileSync(lock, String(process.pid))
    expect(holds()).toBe(true)
    expect(holds(SERVE_COMMIT_DEADLINE_MS + 1_000)).toBe(false)
    writeFileSync(lock, 'not a pid')
    expect(holds()).toBe(false)
  })
})
