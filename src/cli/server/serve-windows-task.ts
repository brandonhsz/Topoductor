import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { win32 } from 'node:path'
import {
  readWindowsServePid,
  readWindowsServeTaskState,
  stopWindowsServeTask,
  windowsSystemProgram
} from '../../shared/remote-runtime/serve-supervisor/windows-serve-task'
import type { ServeServiceRun } from '../../shared/remote-runtime/serve-supervisor/serve-service-unit-removal'
import { RuntimeClientError } from '../runtime/connection/types'
import { clearServeSupervisorBrake } from '../runtime/serve/supervision/serve-supervisor-brake'
import type { ServeServiceSpec } from '../runtime/serve/supervision/serve-service-unit'
import { renderWindowsServeTaskXml } from '../runtime/serve/supervision/serve-windows-task-unit'

export function requireWindowsServeCommand(command: string): void {
  if (win32.extname(command).toLowerCase() !== '.exe') {
    throw new RuntimeClientError(
      'invalid_argument',
      `--command must be the installed Topo app's \`topo.exe\` on Windows: ${command}`
    )
  }
}

async function mustRun(run: ServeServiceRun, name: string, args: string[]): Promise<string> {
  const result = await run(windowsSystemProgram(name), args)
  if (result.code !== 0) {
    throw new RuntimeClientError(
      'service_manager_failed',
      `\`${[name, ...args].join(' ')}\` failed: ${result.out.trim() || `exit ${String(result.code)}`}`
    )
  }
  return result.out
}

async function currentUserSid(run: ServeServiceRun): Promise<string> {
  const out = await mustRun(run, 'whoami.exe', ['/user', '/fo', 'csv', '/nh'])
  const sid = /S-1-[\d-]+/.exec(out)?.[0]
  if (!sid) {
    throw new RuntimeClientError('service_manager_failed', 'Could not read this Windows user id.')
  }
  return sid
}

export async function installWindowsServeTask(
  spec: ServeServiceSpec,
  run: ServeServiceRun,
  userDataPath: string
): Promise<Record<string, unknown>> {
  const taskXml = renderWindowsServeTaskXml(spec, await currentUserSid(run))
  // cmd.exe reads a batch file as it runs it, so a live script must never be rewritten in place.
  if ((await stopWindowsServeTask(spec, run)) === 'timed-out') {
    throw new RuntimeClientError(
      'service_manager_failed',
      `The previous ${spec.name} is still stopping. Run this command again in a minute.`
    )
  }
  mkdirSync(win32.dirname(spec.unitPath), { recursive: true })
  clearServeSupervisorBrake(userDataPath)
  const xmlPath = `${spec.unitPath}.xml`
  writeFileSync(spec.unitPath, spec.content)
  try {
    writeFileSync(xmlPath, `\uFEFF${taskXml}`, 'utf16le')
    await mustRun(run, 'schtasks.exe', ['/create', '/tn', spec.name, '/xml', xmlPath, '/f'])
  } catch (error) {
    rmSync(spec.unitPath, { force: true })
    throw error
  } finally {
    rmSync(xmlPath, { force: true })
  }
  await mustRun(run, 'schtasks.exe', ['/run', '/tn', spec.name])
  return {
    installed: true,
    manager: spec.manager,
    name: spec.name,
    unitPath: spec.unitPath,
    logPath: spec.logPath
  }
}

export async function readWindowsServeTaskStatus(
  spec: ServeServiceSpec,
  run: ServeServiceRun
): Promise<{ verdict: 'live' | 'exited' | 'unverifiable'; pid: number | null; detail: string }> {
  const state = await readWindowsServeTaskState(spec.name, run)
  const pid = await readWindowsServePid(spec.unitPath)
  if (state.kind === 'running') {
    return {
      verdict: 'live',
      pid,
      detail: pid === null ? 'running, waiting to start the server' : 'running'
    }
  }
  if (pid !== null) {
    return { verdict: 'live', pid, detail: 'running outside its scheduled task' }
  }
  return state.kind === 'stopped'
    ? { verdict: 'exited', pid: null, detail: `not running (last result ${state.lastResult})` }
    : { verdict: 'unverifiable', pid: null, detail: state.detail }
}
