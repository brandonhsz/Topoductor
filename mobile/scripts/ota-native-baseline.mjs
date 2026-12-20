#!/usr/bin/env node
// Usage:
//   node scripts/ota-native-baseline.mjs check [--github-output <file>]
//   node scripts/ota-native-baseline.mjs write
// An OTA bundle only runs on binaries with the same native code; the baseline records the native
// fingerprint of the oldest binary OTAs still target (package.json otaMinNativeVersion).
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

const PLATFORMS = ['ios', 'android']
const mobileRoot = path.join(import.meta.dirname, '..')
const baselinePath = path.join(mobileRoot, 'ota-native-baseline.json')
const packageJsonPath = path.join(mobileRoot, 'package.json')
const require = createRequire(import.meta.url)
const { createNativeFingerprint } = require('./native-build-cache.cjs')

async function currentFingerprints() {
  const result = {}
  for (const platform of PLATFORMS) {
    result[platform] = (await createNativeFingerprint(mobileRoot, platform)).hash
  }
  return result
}

export function deployablePlatforms(baseline, current) {
  return PLATFORMS.filter((platform) => baseline[platform] === current[platform])
}

async function check(githubOutput) {
  const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'))
  const { otaMinNativeVersion } = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'))
  if (baseline.nativeVersion !== otaMinNativeVersion) {
    throw new Error(
      `ota-native-baseline.json is for ${baseline.nativeVersion} but otaMinNativeVersion is ${otaMinNativeVersion}; run pnpm ota:baseline.`
    )
  }
  const current = await currentFingerprints()
  const platforms = deployablePlatforms(baseline, current)
  for (const platform of PLATFORMS) {
    const same = platforms.includes(platform)
    // The hashes let a maintainer refresh the baseline from CI's Linux fingerprint.
    console.log(
      `${platform}: ${same ? 'native unchanged since' : 'NATIVE CHANGED since'} ${baseline.nativeVersion} (baseline ${baseline[platform]}, current ${current[platform]})`
    )
  }
  if (githubOutput) {
    fs.appendFileSync(githubOutput, `platforms=${platforms.join(' ')}\n`)
    fs.appendFileSync(githubOutput, `native_version=${baseline.nativeVersion}\n`)
  }
}

async function write() {
  const appJson = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'app.json'), 'utf8'))
  const nativeVersion = appJson.expo.version
  const baseline = { nativeVersion, ...(await currentFingerprints()) }
  fs.writeFileSync(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`)
  const packageJson = fs.readFileSync(packageJsonPath, 'utf8')
  fs.writeFileSync(
    packageJsonPath,
    packageJson.replace(/("otaMinNativeVersion":\s*)"[^"]*"/, `$1"${nativeVersion}"`)
  )
  console.log(`OTA native baseline is now ${nativeVersion}: ${JSON.stringify(baseline)}`)
}

if (import.meta.main) {
  const [command, ...rest] = process.argv.slice(2)
  const outputFlag = rest.indexOf('--github-output')
  if (command === 'check') {
    await check(outputFlag === -1 ? undefined : rest[outputFlag + 1])
  } else if (command === 'write') {
    await write()
  } else {
    console.error('Usage: ota-native-baseline.mjs <check [--github-output <file>]|write>')
    process.exit(1)
  }
}
