import { describe, expect, it } from 'vitest'
import { TOPO_CLI_SHELL_LAUNCHER, topoCliDisplayToolInput } from './topo-cli-display-command'

const launcher = TOPO_CLI_SHELL_LAUNCHER

describe('topoCliDisplayToolInput', () => {
  it.each([
    ['input start', `${launcher} bot item list`, 'topo bot item list'],
    [
      'chain',
      `cd ~/home; ${launcher} a && ${launcher} b\nif ${launcher} c; then { ${launcher} d; }; fi`,
      'cd ~/home; topo a && topo b\nif topo c; then { topo d; }; fi'
    ],
    [
      'env assignment and timeout',
      `FOO=1 ${launcher} a; timeout 30 ${launcher} b`,
      'FOO=1 topo a; timeout 30 topo b'
    ],
    ['quoted env assignment', `FOO="a b" BAR='c' ${launcher} a`, `FOO="a b" BAR='c' topo a`],
    ['launcher in an assignment value', `FOO="${launcher}" ls`, `FOO="${launcher}" ls`],
    ['escaped separator', `echo \\; ${launcher} bot`, `echo \\; ${launcher} bot`],
    [
      'line continuation inside a quoted argument',
      `echo "first\\\n; ${launcher} bot"`,
      `echo "first\\\n; ${launcher} bot"`
    ],
    [
      'absolute launcher path',
      `/Applications/Topo.app/Contents/Resources/bin/topo bot list; (/d/cli/bin/topo-dev a)`,
      'topo bot list; (topo a)'
    ],
    [
      'other paths',
      '/x/topo-backup a; /x/topo/run b; ./bin/topo c; ls /x/bin/topo; "/x/topo" d',
      '/x/topo-backup a; /x/topo/run b; ./bin/topo c; ls /x/bin/topo; "/x/topo" d'
    ],
    [
      'launcher that only starts the program word',
      `${launcher}-helper a; ${launcher}/bin/x b; ${launcher}$X c`,
      `${launcher}-helper a; ${launcher}/bin/x b; ${launcher}$X c`
    ],
    [
      'launcher ended by a redirect, subshell or line continuation',
      `${launcher}>out; (${launcher}); ${launcher}\\\n  bot`,
      'topo>out; (topo); topo\\\n  bot'
    ],
    ['grep pattern', `rg -F '${launcher}' src`, `rg -F '${launcher}' src`],
    ['quoted argument', `echo "x; ${launcher} y"`, `echo "x; ${launcher} y"`],
    ['unclosed quote', `echo 'a; ${launcher} b`, `echo 'a; ${launcher} b`]
  ])('%s', (_case, input, expected) => {
    expect(topoCliDisplayToolInput('Bash', input, true)).toBe(expected)
  })

  it('rewrites only for shell tools', () => {
    expect(topoCliDisplayToolInput('Grep', `${launcher} bot`)).toBe(`${launcher} bot`)
    expect(topoCliDisplayToolInput('exec_command', `${launcher} bot`)).toBe('topo bot')
  })
})
