import { describe, expect, it } from 'vitest'
import { topoCliInvocations, runsTopoOrchestrationWait } from './topo-cli-invocations'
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
    expect(parseTopoBrowserCommand('topo browser click 2>&1 --page p1')?.pageId).toBe('p1')
  })

  it('preserves quoted and escaped redirection-like arguments', () => {
    expect(parseTopoBrowserCommand('topo type --input ">" --page p1')?.pageId).toBe('p1')
    expect(parseTopoBrowserCommand("topo type --input '>' --page p1")?.pageId).toBe('p1')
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

  it('preserves Windows executable paths without corrupting backslashes', () => {
    expect(topoCliInvocations('C:\\Users\\dev\\topo.exe orchestration check --wait')).toEqual([
      ['orchestration', 'check', '--wait']
    ])
  })

  it('ignores shell comments while keeping subsequent lines and non-comment # tokens', () => {
    expect(runsTopoOrchestrationWait('topo orchestration check # --wait')).toBe(false)
    expect(runsTopoOrchestrationWait('# fallback; topo orchestration check --wait')).toBe(false)
    expect(runsTopoOrchestrationWait('topo orchestration check > # --wait')).toBe(false)
    expect(
      runsTopoOrchestrationWait("# Wait for the worker's result\ntopo orchestration check --wait")
    ).toBe(true)
    expect(
      topoCliInvocations(
        'topo orchestration check # note\r\ntopo browser open https://example.com#section'
      )
    ).toEqual([
      ['orchestration', 'check'],
      ['browser', 'open', 'https://example.com#section']
    ])
    expect(topoCliInvocations('topo type --input "# --wait" --title \'# --wait\' \\#bar')).toEqual([
      ['type', '--input', '# --wait', '--title', '# --wait', '#bar']
    ])
  })
})
