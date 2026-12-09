import { expect, it } from 'vitest'
import {
  TOPOD_LAUNCHER_FILENAME,
  TOPOD_NATIVE_CHAT_VISUALS_ARTIFACTS,
  TOPOD_RIPGREP_LICENSE_ARTIFACTS,
  TOPOD_SERVER_ENTRY_FILENAME,
  TOPOD_WINDOWS_REGISTRY_FILENAME,
  topodArtifactFilenames,
  topodRipgrepArtifact,
  topodTemplateCommonFilenames,
  topodTemplatePackagedRipgrep
} from './topod-artifacts'
import {
  topodStandaloneTargetNativeArtifacts,
  topodStandaloneTemplateCommonFilenames
} from './topod-standalone-artifacts'

function rootWorkerEntries(filenames: string[]): string[] {
  return filenames.filter((name) => !name.includes('/') && name.endsWith('.js')).sort()
}

// A misnamed or missing entry here only surfaces as "entry not found" when a worker
// first spawns on a remote host (#54917: the list named computer-use-sidecar-entry.js,
// which no build emits; the bundles emit computer-sidecar.js).
it('standalone slots ship exactly the Node slots’ worker entries', () => {
  const nodeWorkers = rootWorkerEntries(topodTemplateCommonFilenames([])).filter(
    // The compiled topod binary replaces the launcher and server bundles.
    (name) => name !== TOPOD_LAUNCHER_FILENAME && name !== TOPOD_SERVER_ENTRY_FILENAME
  )
  expect(rootWorkerEntries(topodStandaloneTemplateCommonFilenames([]))).toEqual(nodeWorkers)
})

// The build stages resources/licenses/ripgrep verbatim; a stale name here (the list
// used to declare ripgrep/licenses/COPYING) breaks full artifact hashing at build time.
it('standalone slots list exactly the staged ripgrep license files', () => {
  expect(
    topodStandaloneTemplateCommonFilenames([]).filter((name) =>
      name.startsWith('ripgrep/licenses/')
    )
  ).toEqual([...TOPOD_RIPGREP_LICENSE_ARTIFACTS])
})

// Same staging, same risk: the list used to declare native-chat-visuals/*.png files
// that no longer exist in resources/native-chat-visuals.
it('standalone slots list exactly the staged native-chat-visuals files', () => {
  expect(
    topodStandaloneTemplateCommonFilenames([]).filter((name) =>
      name.startsWith('native-chat-visuals/')
    )
  ).toEqual([...TOPOD_NATIVE_CHAT_VISUALS_ARTIFACTS])
})

// Desktop packaging deduplicates ripgrep in every template; a schema-6 standalone
// manifest must stay referenceable or the post-compaction verify refuses the app.
it('accepts packaged ripgrep references for schema 5 and standalone schema 6', () => {
  for (const schemaVersion of [5, 6]) {
    expect(topodTemplatePackagedRipgrep(schemaVersion, 'darwin-arm64', true)).toBe(
      topodRipgrepArtifact('darwin-arm64')
    )
  }
  expect(() => topodTemplatePackagedRipgrep(3, 'darwin-arm64', true)).toThrow(
    /Invalid packaged ripgrep/
  )
})

// Its readers (WSL install check, managed policy, PATH) only resolve the staged binding in a slot.
it('every Windows slot carries the registry binding, so a build or install without it fails', () => {
  for (const target of ['win32-x64', 'win32-arm64']) {
    expect(topodArtifactFilenames(target, [])).toContain(TOPOD_WINDOWS_REGISTRY_FILENAME)
    expect(topodStandaloneTargetNativeArtifacts(target)).toContain(TOPOD_WINDOWS_REGISTRY_FILENAME)
  }
  expect(topodArtifactFilenames('linux-x64-glibc', [])).not.toContain(
    TOPOD_WINDOWS_REGISTRY_FILENAME
  )
})
