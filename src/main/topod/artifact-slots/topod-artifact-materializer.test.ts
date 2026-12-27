import { createHash } from 'node:crypto'
import type * as NodeFs from 'node:fs'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
  pinnedNodeRuntimeAsset,
  type NodeRuntimeTarget
} from '../../../shared/node-runtime/node-runtime-pin'
import {
  TOPOD_MOBILE_WEB_MANIFEST,
  TOPOD_NODE_RUNTIME_MARKER_FILENAME,
  TOPOD_SERVER_TARGET_FILENAME,
  TOPOD_TEMPLATE_MANIFEST_FILENAME,
  TOPOD_TEMPLATE_TARGETS_DIR,
  TOPOD_VERSION_FILENAME,
  topodTemplateCommonFilenames,
  topodTemplateTargetFilenames
} from '../../../shared/remote-runtime/topod-distribution/topod-artifacts'
import {
  getAppEnvironment,
  hasAppEnvironment,
  setAppEnvironment,
  type AppEnvironment
} from '../../../shared/app-lifecycle/app-environment'
import {
  assembleTopodArtifact,
  materializeTopodArtifact,
  resetTopodArtifactMaterializationsForTests
} from './topod-artifact-materializer'
import {
  recordedSlotFromSignatures,
  slotMatchesRecord,
  verifyCompleteArtifact
} from './topod-artifact-source-verification'
import {
  fileSignature,
  TOPOD_ARTIFACT_VERIFICATION_RECORD_FILENAME
} from './topod-artifact-verification-record'

const TARGET = 'linux-x64-glibc' as const
const PAGE_ASSETS = ['out/mobile-web/index.html']
const fileReads = vi.hoisted(() => ({ count: 0 }))

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof NodeFs>()
  return {
    ...actual,
    createReadStream: (...args: Parameters<typeof actual.createReadStream>) => {
      fileReads.count += 1
      return actual.createReadStream(...args)
    }
  }
})
const temporaryDirs: string[] = []

afterEach(() => {
  resetTopodArtifactMaterializationsForTests()
  vi.clearAllMocks()
  for (const dir of temporaryDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function write(path: string, contents: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, contents)
}

const ManifestSchema = z
  .object({
    targets: z.record(
      z.string(),
      z.object({ files: z.record(z.string(), z.string()) }).passthrough()
    ),
    commonSha256: z.record(z.string(), z.string())
  })
  .passthrough()

function targetContents(target: NodeRuntimeTarget, filename: string): string {
  if (filename === TOPOD_SERVER_TARGET_FILENAME) {
    return `${target}\n`
  }
  if (filename === TOPOD_NODE_RUNTIME_MARKER_FILENAME) {
    return `${pinnedNodeRuntimeAsset(target).executableSha256}\n`
  }
  return `${target}:${filename}`
}

function commonContents(filename: string): string {
  if (filename === TOPOD_MOBILE_WEB_MANIFEST) {
    return JSON.stringify({ assets: [{ path: 'index.html' }] })
  }
  return filename === 'topod.js' ? 'topod-entry' : filename
}

function createTemplate(target: NodeRuntimeTarget = TARGET): {
  templateDir: string
  cacheRoot: string
} {
  const root = mkdtempSync(join(tmpdir(), 'topod-artifact-template-'))
  temporaryDirs.push(root)
  const templateDir = join(root, 'template')
  const cacheRoot = join(root, 'cache')
  const commonSha256: Record<string, string> = {}
  for (const filename of topodTemplateCommonFilenames(PAGE_ASSETS)) {
    write(join(templateDir, filename), commonContents(filename))
    commonSha256[filename] = sha256(join(templateDir, filename))
  }
  const targetDir = join(templateDir, TOPOD_TEMPLATE_TARGETS_DIR, target)
  const files: Record<string, string> = {}
  for (const filename of topodTemplateTargetFilenames(target)) {
    write(join(targetDir, filename), targetContents(target, filename))
    files[filename] = sha256(join(targetDir, filename))
  }
  write(join(targetDir, 'agent-browser-linux-x64'), 'browser')
  write(
    join(templateDir, TOPOD_TEMPLATE_MANIFEST_FILENAME),
    JSON.stringify({
      schemaVersion: 3,
      commonSha256,
      targets: {
        [target]: {
          files,
          browserName: 'agent-browser-linux-x64',
          browserSha256: sha256(join(targetDir, 'agent-browser-linux-x64'))
        }
      }
    })
  )
  return { templateDir, cacheRoot }
}

function rewriteManifest(
  templateDir: string,
  change: (manifest: z.infer<typeof ManifestSchema>) => void
): void {
  const manifestPath = join(templateDir, TOPOD_TEMPLATE_MANIFEST_FILENAME)
  const manifest = ManifestSchema.parse(JSON.parse(readFileSync(manifestPath, 'utf8')))
  change(manifest)
  write(manifestPath, JSON.stringify(manifest))
}

describe('assembleTopodArtifact', () => {
  it('rejects a packaged native file that does not match its manifest', async () => {
    const fixture = createTemplate()
    write(
      join(
        fixture.templateDir,
        TOPOD_TEMPLATE_TARGETS_DIR,
        TARGET,
        'node_modules/node-pty/build/Release/pty.node'
      ),
      'corrupted'
    )

    await expect(assembleTopodArtifact({ ...fixture, target: TARGET })).rejects.toThrow(
      'node_modules/node-pty/build/Release/pty.node checksum mismatch'
    )
  })

  it('refuses a template page asset name that escapes the slot', async () => {
    const fixture = createTemplate()
    rewriteManifest(fixture.templateDir, (manifest) => {
      manifest.commonSha256['out/mobile-web/../../escape.js'] = sha256(
        join(fixture.templateDir, 'out/mobile-web/index.html')
      )
    })
    await expect(assembleTopodArtifact({ ...fixture, target: TARGET })).rejects.toThrow(
      'unsafe page asset: out/mobile-web/../../escape.js'
    )
  })

  it('repairs corrupt artifacts beside the old entry and reuses the repair', async () => {
    const fixture = createTemplate()
    const first = await assembleTopodArtifact({ ...fixture, target: TARGET })
    write(join(first, 'topod.js'), 'corrupted-cache-entry')

    const repaired = await assembleTopodArtifact({ ...fixture, target: TARGET })
    expect(repaired).not.toBe(first)
    expect(readFileSync(join(repaired, 'topod.js'))).toEqual(
      readFileSync(join(fixture.templateDir, 'topod.js'))
    )
    expect(await assembleTopodArtifact({ ...fixture, target: TARGET })).toBe(repaired)
    expect(readFileSync(join(first, 'topod.js'), 'utf8')).toBe('corrupted-cache-entry')
  })
})

describe('assembleTopodArtifact verification record', () => {
  // Move the clock beyond fixture writes so signatures count as settled.
  const later = (): number => Date.now() + 60_000

  it.skipIf(process.platform === 'win32')(
    'returns no fileSignature for a symlink so a symlink swap cannot spoof a cached slot',
    async () => {
      const fixture = createTemplate()
      const regularFile = join(fixture.templateDir, 'topod.js')
      const linkPath = join(dirname(fixture.templateDir), 'topod-link.js')
      symlinkSync(regularFile, linkPath)

      expect((await fileSignature(regularFile, later()))?.settled).toBe(true)
      expect(await fileSignature(linkPath, later())).toBeNull()
    }
  )

  it.skipIf(process.platform === 'win32')(
    're-verifies and repairs an in-process cached slot on modification or symlink swap without writing a disk record',
    async () => {
      const fixture = createTemplate()
      const first = await assembleTopodArtifact({ ...fixture, target: TARGET, now: later })
      expect(await assembleTopodArtifact({ ...fixture, target: TARGET, now: later })).toBe(first)
      expect(
        existsSync(join(fixture.cacheRoot, TARGET, TOPOD_ARTIFACT_VERIFICATION_RECORD_FILENAME))
      ).toBe(false)

      const decoy = join(dirname(fixture.templateDir), 'decoy.js')
      writeFileSync(decoy, 'topod-DECOY')
      unlinkSync(join(first, 'topod.js'))
      symlinkSync(decoy, join(first, 'topod.js'))

      const repaired = await assembleTopodArtifact({ ...fixture, target: TARGET, now: later })
      expect(repaired).toBe(`${first}.repair-1`)
      expect(readFileSync(join(repaired, 'topod.js'), 'utf8')).toBe('topod-entry')

      // Settle the repaired slot in process memory, then rewrite in place at the same size.
      expect(await assembleTopodArtifact({ ...fixture, target: TARGET, now: later })).toBe(repaired)
      writeFileSync(join(repaired, 'topod.js'), 'topod-ENTRY')

      const repairedAgain = await assembleTopodArtifact({ ...fixture, target: TARGET, now: later })
      expect(repairedAgain).toBe(`${first}.repair-2`)
      expect(readFileSync(join(repairedAgain, 'topod.js'), 'utf8')).toBe('topod-entry')
    }
  )

  it.skipIf(process.platform === 'win32')(
    'binds slot signatures to O_NOFOLLOW hash handles and rejects symlinks or post-hash directory swaps',
    async () => {
      const fixture = createTemplate()
      const slot = await assembleTopodArtifact({ ...fixture, target: TARGET, now: later })
      const fullVersion = readFileSync(join(slot, TOPOD_VERSION_FILENAME), 'utf8').trim()
      const sources = [{ filename: 'out/mobile-web/index.html', path: '' }]
      const sourceHashes = new Map([
        ['out/mobile-web/index.html', sha256(join(slot, 'out/mobile-web/index.html'))]
      ])

      const signatures = await verifyCompleteArtifact(
        slot,
        fullVersion,
        sources,
        sourceHashes,
        later()
      )
      expect(signatures).not.toBeNull()
      const recorded = recordedSlotFromSignatures(slot, sources, signatures!)
      expect(recorded).not.toBeNull()

      // Replacing the nested directory after hashing must invalidate the hash-bound signature.
      const nestedDir = join(slot, 'out', 'mobile-web')
      const replacementDir = join(slot, 'out', 'mobile-web-replacement')
      write(join(replacementDir, 'index.html'), readFileSync(join(nestedDir, 'index.html'), 'utf8'))
      rmSync(nestedDir, { recursive: true, force: true })
      renameSync(replacementDir, nestedDir)

      expect(await slotMatchesRecord(slot, fullVersion, sources, recorded, later())).toBe(false)

      // A symlink pointing to identical bytes must be rejected by O_NOFOLLOW verification.
      const decoy = join(dirname(fixture.templateDir), 'valid-index.html')
      write(decoy, readFileSync(join(nestedDir, 'index.html'), 'utf8'))
      unlinkSync(join(nestedDir, 'index.html'))
      symlinkSync(decoy, join(nestedDir, 'index.html'))

      expect(
        await verifyCompleteArtifact(slot, fullVersion, sources, sourceHashes, later())
      ).toBeNull()
    }
  )
})

describe('materializeTopodArtifact cancellation', () => {
  it('detaches a cancelled caller without cancelling the shared cache fill', async () => {
    const fixture = createTemplate()
    const first = new AbortController()
    const one = materializeTopodArtifact(TARGET, { ...fixture, signal: first.signal })
    const two = materializeTopodArtifact(TARGET, fixture)
    first.abort(new Error('first cancelled'))
    await expect(one).rejects.toThrow('first cancelled')
    const artifact = await two
    expect(readFileSync(join(artifact, 'topod.js'), 'utf8')).toBe('topod-entry')
  })
})

describe('packaged template lookup', () => {
  const originalResourcesPath = process.resourcesPath
  const originalTemplatePath = process.env.TOPO_TOPOD_TEMPLATE_PATH
  let previousEnvironment: AppEnvironment | null = null

  afterEach(() => {
    Object.defineProperty(process, 'resourcesPath', {
      value: originalResourcesPath,
      configurable: true,
      writable: true
    })
    if (originalTemplatePath === undefined) {
      delete process.env.TOPO_TOPOD_TEMPLATE_PATH
    } else {
      process.env.TOPO_TOPOD_TEMPLATE_PATH = originalTemplatePath
    }
    if (previousEnvironment) {
      setAppEnvironment(previousEnvironment)
    }
  })

  function installPackagedApp(target: NodeRuntimeTarget = TARGET): {
    resourcesDir: string
    userData: string
  } {
    const fixture = createTemplate(target)
    const root = dirname(fixture.templateDir)
    const resourcesDir = join(root, 'Resources')
    mkdirSync(resourcesDir)
    renameSync(fixture.templateDir, join(resourcesDir, 'topod-template'))
    const userData = join(root, 'userData')
    delete process.env.TOPO_TOPOD_TEMPLATE_PATH
    Object.defineProperty(process, 'resourcesPath', {
      value: resourcesDir,
      configurable: true,
      writable: true
    })
    previousEnvironment = hasAppEnvironment() ? getAppEnvironment() : null
    setAppEnvironment({
      getPath: () => userData,
      getAppPath: () => join(resourcesDir, 'app.asar'),
      getVersion: () => '0.0.0-test',
      isPackaged: () => true,
      onWillQuit: () => {},
      exit: () => {},
      getAppMetrics: () => []
    })
    return { resourcesDir, userData }
  }

  it('rejects packagedCommonPaths entries outside allowed Resources/ prefixes', async () => {
    const { resourcesDir } = installPackagedApp()
    const manifestPath = join(resourcesDir, 'topod-template', TOPOD_TEMPLATE_MANIFEST_FILENAME)
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    manifest.schemaVersion = 5
    manifest.packagedCommonPaths = {
      [TOPOD_MOBILE_WEB_MANIFEST]: 'app.asar.unpacked/out/mobile-web/../../secret'
    }
    writeFileSync(manifestPath, JSON.stringify(manifest))

    await expect(materializeTopodArtifact(TARGET)).rejects.toThrow(
      /invalid packagedCommonPaths entry/
    )
  })
})
