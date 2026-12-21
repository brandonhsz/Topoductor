import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WINDOWS_SERVE_SCRIPT_ENV } from '../../../../shared/remote-runtime/serve-supervisor/windows-serve-task'
import { superviseServeService } from './serve-supervised-service'
import { joinWindowsServeService } from './serve-windows-supervision'
import { renderWindowsServeTask, renderWindowsServeTaskXml } from './serve-windows-task-unit'

describe('Windows serve script', () => {
  const render = (userDataPath: string, argv = ['C:\\Topo\\topo.exe', 'serve']) =>
    renderWindowsServeTask({
      localAppDataRoot: 'C:\\Users\\me\\AppData\\Local',
      userDataPath,
      argv
    })

  it('keeps batch metacharacters in a path literal', () => {
    const { content } = render('C:\\100% & me\\%PATH%')
    expect(content).toContain('set "TOPO_USER_DATA_PATH=C:\\100%% & me\\%%PATH%%"\r\n')
    expect(content.replace(/\r\n/g, '')).not.toContain('\n')
  })

  it('refuses values that would end the quoting or the line', () => {
    for (const value of ['x" & calc & "', 'x\r\ncalc', 'x\ncalc']) {
      expect(() => render('C:\\p', ['C:\\topo.exe', 'serve', value])).toThrow(/service script/)
    }
  })

  it('names the task by profile and never puts free text on its command line', () => {
    const spec = render('C:\\A & B')
    expect(spec.name).toBe(render('c:\\a & b').name)
    expect(spec.name).not.toBe(render('C:\\other').name)
    expect(renderWindowsServeTaskXml(spec, 'S-1-5-21-1')).toContain(
      `/d /c ${spec.name}.cmd</Arguments>`
    )
  })
})

describe('Windows serve supervisor', () => {
  let root: string
  const { stdout, stderr } = process
  const writes = [stdout.write, stderr.write] as const
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'topo-serve-script-'))
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    stdout.write = writes[0]
    stderr.write = writes[1]
    try {
      rmSync(root, { recursive: true, force: true })
    } catch {
      // Windows keeps the open log until this worker exits.
    }
  })

  it('repeats the stop request until something handles it once its script is deleted', () => {
    const script = join(root, 'topo-serve-0a1b2c3d.cmd')
    writeFileSync(script, '')
    const env: NodeJS.ProcessEnv = { [WINDOWS_SERVE_SCRIPT_ENV]: script }
    const requestStop = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
    const leave = joinWindowsServeService(env, requestStop)
    expect(env[WINDOWS_SERVE_SCRIPT_ENV]).toBeUndefined()
    expect(readFileSync(join(root, 'topo-serve-0a1b2c3d.pid'), 'utf8')).toBe(String(process.pid))
    vi.advanceTimersByTime(3_000)
    expect(requestStop).not.toHaveBeenCalled()
    rmSync(script)
    vi.advanceTimersByTime(5_000)
    expect(requestStop).toHaveBeenCalledTimes(2)
    leave()
  })

  it('exits for an install instead of waiting among the files it replaces', async () => {
    vi.useRealTimers()
    const runOnce = vi.fn(async () => 0)
    const code = await superviseServeService({
      userDataPath: root,
      executable: process.execPath,
      force: false,
      runOnce,
      log: () => {},
      onStopSignal: () => () => {},
      park: {
        exitForInstall: true,
        heartbeat: () => {},
        unregister: () => {},
        pendingPark: () => null,
        ack: () => {},
        holds: () => true
      }
    })
    expect(code).toBe(1)
    expect(runOnce).not.toHaveBeenCalled()
  })
})
