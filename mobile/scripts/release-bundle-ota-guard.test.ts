import { describe, expect, it } from 'vitest'
import {
  assertReleaseBundleHasOtaConfig,
  isNativeReleaseBundle,
  missingOtaEnv
} from './release-bundle-ota-guard.cjs'

const releaseArgv = ['node', 'expo', 'export:embed', '--platform', 'ios', '--dev', 'false']
const otaEnv = {
  EXPO_PUBLIC_HOT_UPDATER_BASE_URL: 'https://ota.example',
  EXPO_PUBLIC_HOT_UPDATER_API_KEY: 'key'
}

describe('release bundle OTA guard', () => {
  it('recognizes only native release bundles', () => {
    expect(isNativeReleaseBundle(releaseArgv)).toBe(true)
    expect(isNativeReleaseBundle(['node', 'expo', 'export:embed', '--dev=false'])).toBe(true)
    expect(isNativeReleaseBundle(['node', 'expo', 'export:embed', '--dev', 'true'])).toBe(false)
    expect(isNativeReleaseBundle(['node', 'expo', 'start'])).toBe(false)
    expect(isNativeReleaseBundle(['node', 'expo', 'export', '--platform', 'web'])).toBe(false)
  })

  it('names the missing OTA variables of a release bundle', () => {
    expect(missingOtaEnv(releaseArgv, {})).toEqual([
      'EXPO_PUBLIC_HOT_UPDATER_BASE_URL',
      'EXPO_PUBLIC_HOT_UPDATER_API_KEY'
    ])
    expect(missingOtaEnv(releaseArgv, otaEnv)).toEqual([])
    expect(missingOtaEnv(['node', 'expo', 'start'], {})).toEqual([])
  })

  it('fails a release bundle without OTA config unless explicitly opted out', () => {
    expect(() => assertReleaseBundleHasOtaConfig(releaseArgv, {})).toThrow(
      /EXPO_PUBLIC_HOT_UPDATER_BASE_URL, EXPO_PUBLIC_HOT_UPDATER_API_KEY/
    )
    expect(() =>
      assertReleaseBundleHasOtaConfig(releaseArgv, { TOPO_ALLOW_RELEASE_WITHOUT_OTA: '1' })
    ).not.toThrow()
    expect(() => assertReleaseBundleHasOtaConfig(releaseArgv, otaEnv)).not.toThrow()
  })
})
