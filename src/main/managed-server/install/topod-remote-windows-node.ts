// SSH DefaultShell may be cmd.exe, PowerShell or Git Bash; commands must parse identically across all three.
import { currentTopodFence } from '../activation/topod-activation-fence-scope'
import { TOPOD_WINDOWS_FENCE_ARG } from '../host-state/topod-windows-host-fence-ops'
import {
  TOPOD_NODE_RUNTIME_DIR_PREFIX,
  TOPOD_NODE_RUNTIME_WINDOWS_EXECUTABLE,
  TOPOD_RUNTIMES_DIRNAME
} from '../../../shared/remote-runtime/topod-distribution/topod-artifacts'
import {
  pinnedNodeRuntimeAsset,
  type NodeRuntimeTarget
} from '../../../shared/node-runtime/node-runtime-pin'
import { randomUUID } from 'node:crypto'
import type { TopodHostTransport } from './topod-host-transport'
import {
  execCommand,
  isUnconfirmedSshCommandTermination
} from '../../ssh/remote-exec/remote-exec-command'
import { RELAY_REMOTE_DIR } from './remote-install-root'
import {
  joinRemotePath,
  normalizeWindowsRemotePath,
  remoteDirname,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'
import { quotePowerShellLiteral as powerShellLiteral } from '../../../shared/shell/launch/powershell-native-argument'
import { TOPOD_WINDOWS_COMMAND_LINE_UNSAFE_CODE } from '../../topod/diagnostics/topod-host-unavailable'
import {
  TOPOD_WINDOWS_HOST_SCRIPT,
  TOPOD_WINDOWS_HOST_SCRIPT_FILENAME,
  TOPOD_WINDOWS_HOST_SCRIPT_PRESENT,
  type TopodWindowsHostOp
} from '../host-state/topod-windows-host-script'

const BARE_EXECUTABLE = /^[A-Za-z]:\/[A-Za-z0-9._+~/-]+$/u
// Leading digits are quoted: PowerShell would read `1e5` as a number and pass `100000`.
const BARE_ARGUMENT = /^[A-Za-z-][A-Za-z0-9._:+/=-]*$/u
// Match absolute drive paths and ordinary UNC shares without rewriting device prefixes or arbitrary strings.
const WINDOWS_PATH_ARGUMENT =
  /^(?:[A-Za-z]:[/\\]|(?:\\\\|\/\/)(?![?.](?:[/\\]|$))[^/\\]+[/\\][^/\\]+(?:[/\\]|$))/u
// cmd.exe expands %; PowerShell expands $, backticks and typographic quotes inside double quotes.
const UNQUOTABLE = /["%$`\r\n\u201C\u201D\u201E\u2018\u2019\u201A\u201B]/u

export class TopodWindowsCommandLineError extends Error {
  readonly code = TOPOD_WINDOWS_COMMAND_LINE_UNSAFE_CODE
  constructor(value: string) {
    super(
      `Topo cannot pass ${JSON.stringify(value)} to node.exe on this Windows host: it contains ` +
        'a character cmd.exe or PowerShell would expand.'
    )
    this.name = 'TopodWindowsCommandLineError'
  }
}

function hasUnsafeCharacter(value: string): boolean {
  return value.includes('\0') || UNQUOTABLE.test(value)
}

function normalizeWindowsArgument(value: string): string {
  return WINDOWS_PATH_ARGUMENT.test(value) ? normalizeWindowsRemotePath(value) : value
}

function quotedArgument(value: string): string {
  if (BARE_ARGUMENT.test(value)) {
    return value
  }
  // A trailing backslash would escape the closing quote for CommandLineToArgvW.
  if (value === '' || hasUnsafeCharacter(value) || value.endsWith('\\')) {
    throw new TopodWindowsCommandLineError(value)
  }
  return `"${value}"`
}

function isStandaloneWindowsTopodExecutable(program: string): boolean {
  const lower = program.toLowerCase()
  return lower === 'topod.exe' || lower.endsWith('/topod.exe')
}

export function topodWindowsNodeCommandLine(executable: string, args: readonly string[]): string {
  const program = normalizeWindowsRemotePath(executable)
  const normalizedArgs = args.map(normalizeWindowsArgument)
  const standalone = isStandaloneWindowsTopodExecutable(program)
  const argv = normalizedArgs.map(quotedArgument)
  if (!standalone && BARE_EXECUTABLE.test(program)) {
    return [program, ...argv].join(' ')
  }
  // The inner line is single-quoted PowerShell inside one double-quoted argument both shells keep.
  for (const value of [program, ...normalizedArgs]) {
    if (value === '' || hasUnsafeCharacter(value)) {
      throw new TopodWindowsCommandLineError(value)
    }
  }
  // Compiled standalone Bun binaries honor BUN_BE_BUN/BUN_OPTIONS; scrub both across cmd.exe & PowerShell.
  const scrubPrefix = standalone
    ? ['Remove-Item', 'Env:BUN_BE_BUN,Env:BUN_OPTIONS', '-ErrorAction', 'SilentlyContinue;']
    : []
  const inner = [...scrubPrefix, '&', ...[program, ...normalizedArgs].map(powerShellLiteral)].join(
    ' '
  )
  return `powershell.exe -NoProfile -NonInteractive -Command "${inner}"`
}

export function topodRemoteBaseDir(host: RemoteHostPlatform, remoteHome: string): string {
  return joinRemotePath(host, remoteHome, RELAY_REMOTE_DIR)
}

export function topodWindowsBaseDir(host: RemoteHostPlatform, slotDir: string): string {
  return remoteDirname(slotDir, host)
}

export function topodWindowsPinnedNodePath(host: RemoteHostPlatform, baseDir: string): string {
  const target: NodeRuntimeTarget = host.arch === 'arm64' ? 'win32-arm64' : 'win32-x64'
  return joinRemotePath(
    host,
    baseDir,
    TOPOD_RUNTIMES_DIRNAME,
    `${TOPOD_NODE_RUNTIME_DIR_PREFIX}${pinnedNodeRuntimeAsset(target).executableSha256}`,
    TOPOD_NODE_RUNTIME_WINDOWS_EXECUTABLE
  )
}

function topodWindowsHostScriptPath(host: RemoteHostPlatform, baseDir: string): string {
  return joinRemotePath(host, baseDir, TOPOD_WINDOWS_HOST_SCRIPT_FILENAME)
}

export function topodWindowsHostOpCommand(
  host: RemoteHostPlatform,
  baseDir: string,
  op: TopodWindowsHostOp,
  args: readonly string[]
): string {
  const fence = currentTopodFence()
  return topodWindowsNodeCommandLine(topodWindowsPinnedNodePath(host, baseDir), [
    topodWindowsHostScriptPath(host, baseDir),
    ...(fence ? [TOPOD_WINDOWS_FENCE_ARG, fence.lockDir, fence.token] : []),
    op,
    ...args
  ])
}

export function topodWindowsSlotOpCommand(
  host: RemoteHostPlatform,
  slotDir: string,
  op: TopodWindowsHostOp,
  args: readonly string[]
): string {
  return topodWindowsHostOpCommand(host, topodWindowsBaseDir(host, slotDir), op, args)
}

export function topodWindowsHomeOpCommand(
  host: RemoteHostPlatform,
  remoteHome: string,
  op: TopodWindowsHostOp,
  args: readonly string[]
): string {
  return topodWindowsHostOpCommand(host, topodRemoteBaseDir(host, remoteHome), op, args)
}

export type WindowsPreparationStep =
  | 'windows_script_write'
  | 'windows_script_exec'
  | 'windows_script_marker'
  | 'windows_node_prepare'
  | 'windows_script_probe'

const prepSteps = new WeakMap<object, WindowsPreparationStep>()
export const tagWindowsPreparationError = <T>(e: T, step: WindowsPreparationStep): T => {
  if (typeof e === 'object' && e !== null && !prepSteps.has(e)) {
    prepSteps.set(e, step)
  }
  return e
}
export const readWindowsPreparationStep = (e: unknown): WindowsPreparationStep | null =>
  typeof e === 'object' && e !== null ? (prepSteps.get(e) ?? null) : null
const failAs = (step: WindowsPreparationStep) => (e: unknown) => {
  throw tagWindowsPreparationError(e, step)
}

const stagedHostScripts = new WeakMap<TopodHostTransport, Set<string>>()

/** Content-addressed scripts publish atomically so concurrent readers never see truncated code. */
export async function installTopodWindowsHostScript(
  target: { conn: TopodHostTransport; host: RemoteHostPlatform; signal?: AbortSignal },
  baseDir: string
): Promise<void> {
  const scriptPath = topodWindowsHostScriptPath(target.host, baseDir)
  const staged = stagedHostScripts.get(target.conn) ?? new Set<string>()
  stagedHostScripts.set(target.conn, staged)
  if (staged.has(scriptPath)) {
    return
  }
  // Run staged host-script ops rather than inline code.
  const runOp = async (
    script: string,
    op: TopodWindowsHostOp,
    args: string[]
  ): Promise<boolean> => {
    const command = topodWindowsNodeCommandLine(topodWindowsPinnedNodePath(target.host, baseDir), [
      script,
      op,
      ...args
    ])
    const answer = await execCommand(target.conn, command, {
      wrapCommand: false,
      signal: target.signal
    }).catch((error: unknown) => {
      if (
        op !== 'script-present' ||
        target.signal?.aborted ||
        (error instanceof Error && error.name === 'AbortError') ||
        isUnconfirmedSshCommandTermination(error)
      ) {
        throw error
      }
      return ''
    })
    return answer.trim().split(/\r?\n/u).at(-1) === TOPOD_WINDOWS_HOST_SCRIPT_PRESENT
  }
  if (!(await runOp(scriptPath, 'script-present', []).catch(failAs('windows_script_probe')))) {
    const partial = `${scriptPath}.${randomUUID()}.partial`
    await target.conn
      .writeFile(partial, TOPOD_WINDOWS_HOST_SCRIPT, {
        hostPlatform: target.host,
        signal: target.signal
      })
      .catch(failAs('windows_script_write'))
    if (
      !(await runOp(partial, 'script-install', [scriptPath]).catch(failAs('windows_script_exec')))
    ) {
      throw tagWindowsPreparationError(
        new Error(`Could not stage the topod host script at ${scriptPath}.`),
        'windows_script_marker'
      )
    }
  }
  staged.add(scriptPath)
}

export function readTopodWindowsEncodedAnswer(output: string, marker: string): string | null {
  const line = output
    .split(/\r?\n/u)
    .map((candidate) => candidate.trim())
    .findLast((candidate) => candidate === marker || candidate.startsWith(`${marker} `))
  if (line === undefined) {
    return null
  }
  const encoded = line.slice(marker.length).trim()
  if (!/^[A-Za-z0-9+/]*={0,2}$/u.test(encoded)) {
    return null
  }
  return Buffer.from(encoded, 'base64').toString('utf8')
}
