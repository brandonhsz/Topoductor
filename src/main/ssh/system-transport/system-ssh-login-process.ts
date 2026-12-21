import { spawn, type ChildProcess } from 'node:child_process'
import { signalProcessTree } from '@topo/process-host/process-tree-termination'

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
    env: { ...process.env, ...connectionEnv, ...login?.env },
    finish: (code) => login?.finish(code)
  }
}

export function spawnSystemSshProcess(
  sshPath: string,
  args: string[],
  connectionEnv?: NodeJS.ProcessEnv
): ChildProcess {
  const stdio: ['pipe', 'pipe', 'pipe'] = ['pipe', 'pipe', 'pipe']
  if (!connectionEnv) {
    return spawn(sshPath, args, { stdio, windowsHide: true })
  }
  let proc: ChildProcess | null = null
  // A cancelled ssh would go on to send empty passwords.
  const login = beginSystemSshLogin(connectionEnv, async () =>
    proc ? signalProcessTree(proc) : false
  )
  try {
    proc = spawn(sshPath, args, { stdio, windowsHide: true, env: login.env })
  } catch (error) {
    login.finish(null)
    throw error
  }
  proc.once('exit', (code) => login.finish(code))
  proc.once('error', () => login.finish(null))
  return proc
}
