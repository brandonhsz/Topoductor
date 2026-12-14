// A release binary bundled without these silently skips every OTA for its lifetime.
const OTA_ENV_NAMES = ['EXPO_PUBLIC_HOT_UPDATER_BASE_URL', 'EXPO_PUBLIC_HOT_UPDATER_API_KEY']
const OPT_OUT_ENV = 'TOPO_ALLOW_RELEASE_WITHOUT_OTA'

/**
 * True for the native release bundle Xcode, Gradle and hot-updater build via `expo export:embed --dev false`.
 * @param {string[]} argv
 */
function isNativeReleaseBundle(argv) {
  if (!argv.includes('export:embed')) {
    return false
  }
  const devFlag = argv.findIndex((arg) => arg === '--dev' || arg.startsWith('--dev='))
  if (devFlag === -1) {
    return false
  }
  const value = argv[devFlag].startsWith('--dev=')
    ? argv[devFlag].slice('--dev='.length)
    : argv[devFlag + 1]
  return value === 'false'
}

/** @param {string[]} argv @param {Record<string, string | undefined>} env */
function missingOtaEnv(argv, env) {
  if (!isNativeReleaseBundle(argv) || env[OPT_OUT_ENV] === '1') {
    return []
  }
  return OTA_ENV_NAMES.filter((name) => !env[name])
}

/** @param {string[]} [argv] @param {Record<string, string | undefined>} [env] */
function assertReleaseBundleHasOtaConfig(argv = process.argv, env = process.env) {
  const missing = missingOtaEnv(argv, env)
  if (missing.length > 0) {
    throw new Error(
      `Release bundle without OTA config: ${missing.join(', ')} not set. ` +
        'Put them in mobile/.env.local (or the environment), or set ' +
        `${OPT_OUT_ENV}=1 to ship a binary that never receives OTA updates.`
    )
  }
}

module.exports = { assertReleaseBundleHasOtaConfig, isNativeReleaseBundle, missingOtaEnv }
