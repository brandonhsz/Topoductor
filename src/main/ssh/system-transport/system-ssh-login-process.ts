import type { ChildProcess } from 'node:child_process'
import { spawnProcess } from '@topo/process-host'
import {
  childProcessHasExited,
  signalProcessTree
} from '@topo/process-host/process-tree-termination'
import {
  snapshotWindowsProcessTree,
  terminateWindowsProcessTreeMembers
} from '../../windows/windows-process-tree-identity'
import { createSystemSshEnv } from './system-ssh-env'

/** One ssh process tree's askpass credentials, from its spawn to its exit. */
export type SystemSshLogin = {
  env: NodeJS.ProcessEnv
  /** `code` is null when the process was killed or never started. */
  finish: (code: number | null) => void
}

export type KillCancelledSsh = () => Promise<unknown>
type BeginSystemSshLogin = (killCancelled?: KillCancelledSsh) => SystemSshLogin

const loginsByConnectionEnv = new WeakMap<NodeJS.ProcessEnv, BeginSystemSshLogin>()

/** Callers keep passing one connection env around; each process started with it gets its own login. */
export function registerSystemSshLogins(
  connectionEnv: NodeJS.ProcessEnv,
  begin: BeginSystemSshLogin
): void {
  loginsByConnectionEnv.set(connectionEnv, begin)
}

export function beginSystemSshLogin(
  connectionEnv: NodeJS.ProcessEnv,
  killCancelled?: KillCancelledSsh
): SystemSshLogin {
  const login = loginsByConnectionEnv.get(connectionEnv)?.(killCancelled)
  return {
    env: { ...createSystemSshEnv(), ...connectionEnv, ...login?.env },
    finish: (code) => login?.finish(code)
  }
}

/** Parents first: ssh sends an empty password if its askpass ends before it, and taskkill keeps no order. */
export async function endWindowsSshTree(child: ChildProcess): Promise<boolean> {
  const snapshot = child.pid ? await snapshotWindowsProcessTree(child.pid) : null
  const ended =
    snapshot !== null &&
    !childProcessHasExited(child) &&
    terminateWindowsProcessTreeMembers({
      root: snapshot.root,
      members: [snapshot.root, ...snapshot.members]
    })
  return ended || signalProcessTree(child)
}

export function spawnSystemSshProcess(
  sshPath: string,
  args: string[],
  connectionEnv?: NodeJS.ProcessEnv
): ChildProcess {
  if (!connectionEnv) {
    return spawnProcess({ program: sshPath, args, stdio: 'pipe', env: createSystemSshEnv() })
  }
  let proc: ChildProcess | null = null
  // A cancelled ssh would go on to send empty passwords.
  const login = beginSystemSshLogin(connectionEnv, async () =>
    proc ? endWindowsSshTree(proc) : false
  )
  try {
    proc = spawnProcess({ program: sshPath, args, stdio: 'pipe', env: login.env })
  } catch (error) {
    login.finish(null)
    throw error
  }
  proc.once('exit', (code) => login.finish(code))
  proc.once('error', () => login.finish(null))
  return proc
}
