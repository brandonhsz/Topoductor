import { describe, expect, it } from 'vitest'
import { readWindowsServeTaskState } from './windows-serve-task'

describe('Windows serve task state', () => {
  const row = (lastResult: string): string =>
    `"PC","\\topo-serve-0a1b2c3d","N/A","En ejecución","Solo interactivo","20/12/2026 07:48:59 p. m.","${lastResult}","N/A","conhost.exe --headless","N/A"\r\n`

  it('reads the result code, not the translated status', async () => {
    const read = (code: number | null, out: string) =>
      readWindowsServeTaskState('topo-serve-0a1b2c3d', async () => ({ code, out }))
    expect(await read(0, row('267009'))).toEqual({ kind: 'running' })
    expect(await read(0, row('267014'))).toEqual({ kind: 'stopped', lastResult: 267014 })
    expect(await read(0, row('-2147024894'))).toEqual({
      kind: 'stopped',
      lastResult: -2147024894
    })
  })

  it('never guesses when Task Scheduler does not answer', async () => {
    const read = (code: number | null, out: string) =>
      readWindowsServeTaskState('topo-serve-0a1b2c3d', async () => ({ code, out }))
    expect(await read(1, 'ERROR: Access is denied.')).toEqual({
      kind: 'unknown',
      detail: 'ERROR: Access is denied.'
    })
    expect((await read(null, '')).kind).toBe('unknown')
    expect((await read(0, 'unexpected output')).kind).toBe('unknown')
  })
})
