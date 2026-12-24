import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { getTopoCliCommandNameForPlatform } from '../../../../shared/cli/topo-cli-command-name'
import { resolveClaudeAgentTeamsShimBin } from './claude-agent-teams-shim-env'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

function makeTempDir(): string {
  const root = mkdtempSync(join(tmpdir(), 'topo-agent-teams-shim-'))
  roots.push(root)
  return root
}

function writeExecutable(filePath: string): void {
  writeFileSync(filePath, '#!/usr/bin/env sh\nexit 0\n', 'utf8')
  if (process.platform !== 'win32') {
    chmodSync(filePath, 0o755)
  }
}

describe('resolveClaudeAgentTeamsShimBin', () => {
  it('skips directories on PATH when resolving a bare TOPO_AGENT_TEAMS_SHIM_BIN override', () => {
    const root = makeTempDir()
    const shadowDir = join(root, 'shadow')
    const binDir = join(root, 'bin')
    mkdirSync(join(shadowDir, 'topo-custom'), { recursive: true })
    mkdirSync(binDir, { recursive: true })
    const realBin = join(binDir, 'topo-custom')
    writeExecutable(realBin)

    const resolved = resolveClaudeAgentTeamsShimBin({
      PATH: `${shadowDir}${delimiter}${binDir}`,
      TOPO_AGENT_TEAMS_SHIM_BIN: 'topo-custom'
    })

    expect(resolved).toBe(realBin)
  })

  it('skips directories on PATH when resolving the default Topo CLI command', () => {
    const root = makeTempDir()
    const shadowDir = join(root, 'shadow')
    const binDir = join(root, 'bin')
    const cliName = getTopoCliCommandNameForPlatform(process.platform)
    mkdirSync(join(shadowDir, cliName), { recursive: true })
    mkdirSync(binDir, { recursive: true })
    const realBin = join(binDir, cliName)
    writeExecutable(realBin)

    const resolved = resolveClaudeAgentTeamsShimBin({
      PATH: `${shadowDir}${delimiter}${binDir}`
    })

    expect(resolved).toBe(realBin)
  })

  it('returns null when only a same-named directory exists on PATH', () => {
    const root = makeTempDir()
    const shadowDir = join(root, 'shadow')
    mkdirSync(join(shadowDir, 'topo-custom'), { recursive: true })

    const resolved = resolveClaudeAgentTeamsShimBin({
      PATH: shadowDir,
      TOPO_AGENT_TEAMS_SHIM_BIN: 'topo-custom'
    })

    expect(resolved).toBeNull()
  })

  it.skipIf(process.platform === 'win32')(
    'accepts a symlink to an executable file while skipping a symlink to a directory',
    () => {
      const root = makeTempDir()
      const shadowDir = join(root, 'shadow')
      const binDir = join(root, 'bin')
      const targetDir = join(root, 'target-dir')
      const targetFile = join(root, 'target-bin')
      mkdirSync(shadowDir, { recursive: true })
      mkdirSync(binDir, { recursive: true })
      mkdirSync(targetDir, { recursive: true })
      writeExecutable(targetFile)

      symlinkSync(targetDir, join(shadowDir, 'topo-custom'))
      const fileLink = join(binDir, 'topo-custom')
      symlinkSync(targetFile, fileLink)

      const resolved = resolveClaudeAgentTeamsShimBin({
        PATH: `${shadowDir}${delimiter}${binDir}`,
        TOPO_AGENT_TEAMS_SHIM_BIN: 'topo-custom'
      })

      expect(resolved).toBe(fileLink)
    }
  )
})
