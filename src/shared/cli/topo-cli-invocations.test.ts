import { describe, expect, it } from 'vitest'
import {
  topoCliInvocations,
  runsTopoOrchestrationWait,
  runsTopoOrchestrationWorkerStart
} from './topo-cli-invocations'
import { parseTopoBrowserCommand } from '../browser/automation/topo-browser-cli-commands'

describe('topoCliInvocations and runsTopoOrchestrationWait', () => {
  it('keeps shell redirections (2>&1, &>) inside the same command segment and excludes redirection operands', () => {
    expect(runsTopoOrchestrationWait('topo orchestration check 2>&1 --wait')).toBe(true)
    expect(runsTopoOrchestrationWait('topo orchestration check &>out.log --wait')).toBe(true)
    expect(runsTopoOrchestrationWait('topo orchestration check >"out.log" --wait')).toBe(true)
    expect(runsTopoOrchestrationWait('topo >out".log" orchestration check --wait')).toBe(true)
    expect(runsTopoOrchestrationWait('topo orchestration check &> --wait')).toBe(false)
    expect(runsTopoOrchestrationWait('topo orchestration check > --wait')).toBe(false)
    expect(runsTopoOrchestrationWait('topo orchestration check 2>&1 | tee log.txt --wait')).toBe(
      false
    )
    expect(runsTopoOrchestrationWait('topo orchestration check --wait 2>&1 | tee log.txt')).toBe(
      true
    )
    expect(parseTopoBrowserCommand('topo browser click 2>&1 --page p1')).toEqual({ pageId: 'p1' })
  })

  it('preserves quoted and escaped redirection-like arguments', () => {
    expect(parseTopoBrowserCommand('topo type --input ">" --page p1')).toEqual({ pageId: 'p1' })
    expect(parseTopoBrowserCommand("topo type --input '>' --page p1")).toEqual({ pageId: 'p1' })
    expect(topoCliInvocations('topo type --input ">" --page p1')).toEqual([
      ['type', '--input', '>', '--page', 'p1']
    ])
    expect(topoCliInvocations('topo type --input \\> --page p1')).toEqual([
      ['type', '--input', '>', '--page', 'p1']
    ])
    expect(topoCliInvocations('topo type --input ">out.log" --page p1')).toEqual([
      ['type', '--input', '>out.log', '--page', 'p1']
    ])
    expect(topoCliInvocations('topo type --input \\>out.log --page p1')).toEqual([
      ['type', '--input', '>out.log', '--page', 'p1']
    ])
  })

  it('allows quoted values in leading environment assignments while rejecting quoted executables', () => {
    expect(runsTopoOrchestrationWait('FOO="bar" topo orchestration check --wait')).toBe(true)
    expect(parseTopoBrowserCommand('FOO="bar baz" topo browser click --page p1')).toEqual({
      pageId: 'p1'
    })
    expect(runsTopoOrchestrationWait('"FOO=bar" topo orchestration check --wait')).toBe(false)
  })

  it('respects backslash-escaped quotes, backslashes, and escaped redirection characters', () => {
    expect(runsTopoOrchestrationWait('echo "say \\" ; topo orchestration check --wait"')).toBe(
      false
    )
    expect(runsTopoOrchestrationWait('echo "dir\\\\" && topo orchestration check --wait')).toBe(
      true
    )
    expect(runsTopoOrchestrationWait("echo 'dir\\' && topo orchestration check --wait")).toBe(true)
    expect(runsTopoOrchestrationWait('echo foo\\;topo orchestration check --wait')).toBe(false)
    expect(runsTopoOrchestrationWait('echo \\>& topo orchestration check --wait')).toBe(true)
  })

  it('recognizes global CLI flags before orchestration check --wait and excludes enabled --help', () => {
    expect(runsTopoOrchestrationWait('topo --json orchestration check --wait')).toBe(true)
    expect(
      runsTopoOrchestrationWait('topo --environment prod --json orchestration check --wait')
    ).toBe(true)
    expect(runsTopoOrchestrationWait('topo --environment=prod orchestration check --wait')).toBe(
      true
    )
    expect(runsTopoOrchestrationWait('topo --help orchestration check --wait')).toBe(false)
    expect(runsTopoOrchestrationWait('topo orchestration check --wait --help')).toBe(false)
    expect(runsTopoOrchestrationWait('topo --help=false orchestration check --wait')).toBe(true)
    expect(runsTopoOrchestrationWait('topo worktree list orchestration check --wait')).toBe(false)
  })

  it('reads commands split over lines with a trailing backslash', () => {
    expect(runsTopoOrchestrationWait('npm test && \\\n  topo orchestration check --wait')).toBe(
      true
    )
    expect(runsTopoOrchestrationWait('topo \\\r\n  orchestration check --wait')).toBe(true)
  })

  it('recognizes worker-start with global flags, redirections and a timeout prefix', () => {
    expect(
      runsTopoOrchestrationWorkerStart(
        'timeout -k 5 600 topo --json orchestration worker-start 2>&1'
      )
    ).toBe(true)
    expect(runsTopoOrchestrationWorkerStart('topo --json orchestration check --wait')).toBe(false)
  })

  it('preserves Windows executable paths without corrupting backslashes', () => {
    expect(topoCliInvocations('C:\\Users\\dev\\topo.exe orchestration check --wait')).toEqual([
      ['orchestration', 'check', '--wait']
    ])
  })
})
