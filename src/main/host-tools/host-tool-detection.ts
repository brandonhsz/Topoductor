import { arch, availableParallelism, homedir, totalmem } from 'node:os'
import { join } from 'node:path'
import type { HostTool, HostToolsReport } from '../../shared/execution-host/host-tools'
import type { EnvironmentDoctorDeps } from '../environment-doctor/environment-doctor'

const PROBE_TIMEOUT_MS = 10_000

export type HostToolDetectionDeps = Pick<
  EnvironmentDoctorDeps,
  'platform' | 'prepare' | 'run' | 'findCommands' | 'exists'
> & {
  isWslAvailable: () => Promise<boolean>
  env: NodeJS.ProcessEnv
}

type Probe = (deps: HostToolDetectionDeps) => Promise<HostTool | null>

async function readStdout(
  deps: HostToolDetectionDeps,
  program: string,
  args: readonly string[]
): Promise<string | null> {
  try {
    const result = await deps.run(program, [...args], {
      cwd: homedir(),
      timeoutMs: PROBE_TIMEOUT_MS
    })
    return result.code === 0 ? result.stdout : null
  } catch {
    return null
  }
}

async function hasXcodeApp(deps: HostToolDetectionDeps): Promise<boolean> {
  if (deps.platform !== 'darwin') {
    return false
  }
  // Without developer tools, the xcodebuild and xcrun shims open an installer dialog; this does not.
  const selected = (await readStdout(deps, '/usr/bin/xcode-select', ['-p']))?.trim()
  return selected ? !selected.includes('/CommandLineTools') : false
}

const xcode: Probe = async (deps) => {
  if (!(await hasXcodeApp(deps))) {
    return null
  }
  // Fails until the Xcode license is accepted, when builds fail too.
  const output = await readStdout(deps, 'xcodebuild', ['-version'])
  if (output === null) {
    return null
  }
  const version = /^Xcode (\S+)/m.exec(output)?.[1]
  return { id: 'xcode', ...(version ? { version } : {}) }
}

const iosSimulator: Probe = async (deps) => {
  if (!(await hasXcodeApp(deps))) {
    return null
  }
  const output = await readStdout(deps, 'xcrun', ['simctl', 'list', 'devices', 'available'])
  return output && /^-- iOS [\d.]+ --\r?\n\s+\S/m.test(output) ? { id: 'ios-simulator' } : null
}

const appleSigning: Probe = async (deps) => {
  if (deps.platform !== 'darwin') {
    return null
  }
  const output = await readStdout(deps, '/usr/bin/security', [
    'find-identity',
    '-v',
    '-p',
    'codesigning'
  ])
  return output && /^\s*[1-9]\d* valid identities found/m.test(output)
    ? { id: 'apple-signing' }
    : null
}

const DEFAULT_ANDROID_SDK: Partial<Record<NodeJS.Platform, readonly string[]>> = {
  darwin: ['Library', 'Android', 'sdk'],
  linux: ['Android', 'Sdk'],
  win32: ['AppData', 'Local', 'Android', 'Sdk']
}

const androidSdk: Probe = async (deps) => {
  const defaultRoot = DEFAULT_ANDROID_SDK[deps.platform]
  const roots = [
    deps.env.ANDROID_HOME,
    deps.env.ANDROID_SDK_ROOT,
    defaultRoot && join(homedir(), ...defaultRoot)
  ]
  for (const root of roots) {
    if (root && (await deps.exists(join(root, 'platforms')))) {
      return { id: 'android-sdk' }
    }
  }
  return null
}

// Asks the daemon: an installed but stopped Docker cannot build anything.
const docker: Probe = async (deps) => {
  if (!(await deps.findCommands(['docker'])).has('docker')) {
    return null
  }
  const version = (
    await readStdout(deps, 'docker', ['version', '--format', '{{.Server.Version}}'])
  )?.trim()
  return version ? { id: 'docker', version } : null
}

const nvidiaGpu: Probe = async (deps) =>
  (await deps.findCommands(['nvidia-smi'])).has('nvidia-smi') &&
  (await readStdout(deps, 'nvidia-smi', ['-L']))?.trim()
    ? { id: 'nvidia-gpu' }
    : null

const wsl: Probe = async (deps) =>
  deps.platform === 'win32' && (await deps.isWslAvailable()) ? { id: 'wsl' } : null

const PROBES: readonly Probe[] = [
  xcode,
  iosSimulator,
  appleSigning,
  androidSdk,
  docker,
  nvidiaGpu,
  wsl
]

export async function detectHostTools(deps: HostToolDetectionDeps): Promise<HostToolsReport> {
  await deps.prepare()
  const tools = await Promise.all(PROBES.map((probe) => probe(deps).catch(() => null)))
  return {
    platform: deps.platform,
    arch: arch(),
    cpuCount: availableParallelism(),
    memoryBytes: totalmem(),
    tools: tools.filter((tool) => tool !== null)
  }
}
