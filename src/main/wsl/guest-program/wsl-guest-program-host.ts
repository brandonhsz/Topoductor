import { win32 } from 'node:path'
import { spawnProcess } from '@topo/process-host'
import { windowsSystem32Binary } from '@topo/process-host/windows-system-binary'
import type { GuestHelpersHost } from './guest-program-host'
import { blockedWslDistroForExec } from '../discovery/wsl-background-exec-gate'

export function wslGuestHelpersHost(distro: string): GuestHelpersHost {
  const program = windowsSystem32Binary('wsl.exe')
  return {
    key: `wsl:${distro.toLowerCase()}`,
    kind: 'wsl',
    homeDir: '.topo-wsl/guest-helpers',
    run: async (command) =>
      spawnProcess({
        program,
        args: ['-d', distro, '--exec', 'sh', '-c', command],
        stdio: 'pipe',
        env: { ...process.env, WSL_UTF8: '1' },
        // The app's own folder may be a deleted worktree.
        cwd: win32.dirname(program)
      }),
    mayRun: async () => !(await blockedWslDistroForExec(distro, { fresh: true }))
  }
}
