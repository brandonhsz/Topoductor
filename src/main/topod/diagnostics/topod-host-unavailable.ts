// Remember repeatable deployment refusals per app version; host-fixable settings must be reprobed.
import {
  parseIncompatibleArchitecture,
  parseMissingSharedLibrary,
  parseNodeAbiMismatch,
  parseUnmetCxxVersion,
  parseUnmetGlibcVersion
} from '../native-runtime/native-host-abi'

export class TopodHostUnsupportedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TopodHostUnsupportedError'
  }
}

export class TopodArtifactsUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TopodArtifactsUnavailableError'
  }
}

export class TopodStdioBridgeUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TopodStdioBridgeUnavailableError'
  }
}

export const TOPOD_TUNNEL_UNAVAILABLE_REASON = 'ssh_tunnel_unavailable'
export const TOPOD_WINDOWS_LAUNCH_REFUSED_CODE = 'topod_windows_launch_refused'
export const TOPOD_WINDOWS_COMMAND_LINE_UNSAFE_CODE = 'topod_windows_command_line_unsafe'

export type TopodHostUnavailableReason =
  | 'unsupported_host'
  | 'artifacts_unavailable'
  | 'libc_unidentified'
  | 'runtime_self_test'
  | 'runtime_missing_library'
  | 'runtime_noexec'
  | 'windows_build_unsupported'
  | 'windows_no_extractor'
  | 'security_software'
  | 'native_preflight'
  | typeof TOPOD_TUNNEL_UNAVAILABLE_REASON

const UNAVAILABLE_BY_ERROR_NAME: Record<string, TopodHostUnavailableReason> = {
  TopodHostUnsupportedError: 'unsupported_host',
  TopodArtifactsUnavailableError: 'artifacts_unavailable',
  TopodRemoteLaunchUnsupportedError: 'unsupported_host',
  UnidentifiedHostLibcError: 'libc_unidentified',
  RemoteNodeRuntimeSelfTestError: 'runtime_self_test',
  RemoteNodeRuntimeMissingLibraryError: 'runtime_missing_library',
  RemoteNodeRuntimeNoexecError: 'runtime_noexec',
  RemoteWindowsBuildUnsupportedError: 'windows_build_unsupported',
  RemoteNodeRuntimeNoExtractorError: 'windows_no_extractor',
  RemoteNodeRuntimeSecurityModifiedError: 'security_software',
  TopodStdioBridgeUnavailableError: TOPOD_TUNNEL_UNAVAILABLE_REASON,
  TopodWindowsLaunchRefusedError: 'unsupported_host',
  TopodWindowsCommandLineError: 'unsupported_host'
}

// Permanent Windows refusals repeat; preflight failures only repeat on loader/ABI incompatibility.
const UNAVAILABLE_BY_DEFERRAL_CODE: Record<string, TopodHostUnavailableReason> = {
  [TOPOD_WINDOWS_LAUNCH_REFUSED_CODE]: 'unsupported_host',
  [TOPOD_WINDOWS_COMMAND_LINE_UNSAFE_CODE]: 'unsupported_host'
}

const MUSL_MISSING_SYMBOL = /Error relocating [^\r\n]+: [^\r\n]+: symbol not found/

function classifyPreflightUnavailableReason(reason: string): TopodHostUnavailableReason | null {
  if (!reason) {
    return null
  }
  if (
    parseUnmetGlibcVersion(reason) ||
    parseUnmetCxxVersion(reason) ||
    parseNodeAbiMismatch(reason) ||
    MUSL_MISSING_SYMBOL.test(reason)
  ) {
    return 'native_preflight'
  }
  if (parseIncompatibleArchitecture(reason)) {
    return 'unsupported_host'
  }
  if (parseMissingSharedLibrary(reason)) {
    return 'runtime_missing_library'
  }
  return null
}

// Reprobed on every connect, so fixing or upgrading the host needs no new Topo version.
const FIXABLE_ON_HOST: ReadonlySet<string> = new Set<TopodHostUnavailableReason>([
  'runtime_missing_library',
  'runtime_noexec',
  'windows_build_unsupported',
  'windows_no_extractor'
])

export function isTopodHostUnavailableFixableOnHost(reason: string): boolean {
  return FIXABLE_ON_HOST.has(reason)
}

export function topodCandidateLaunchFailureCode(error: unknown): string {
  const code = error instanceof Error && 'code' in error ? error.code : undefined
  return code === TOPOD_WINDOWS_LAUNCH_REFUSED_CODE ||
    code === TOPOD_WINDOWS_COMMAND_LINE_UNSAFE_CODE
    ? code
    : 'topod_candidate_launch_failed'
}

export function classifyTopodHostUnavailable(failure: unknown): TopodHostUnavailableReason | null {
  if (failure instanceof Error) {
    return UNAVAILABLE_BY_ERROR_NAME[failure.name] ?? null
  }
  if (failure && typeof failure === 'object' && 'code' in failure) {
    const code = failure.code
    if (typeof code !== 'string') {
      return null
    }
    if (code === 'topod_candidate_preflight_failed') {
      const reason = 'reason' in failure && typeof failure.reason === 'string' ? failure.reason : ''
      return classifyPreflightUnavailableReason(reason)
    }
    return UNAVAILABLE_BY_DEFERRAL_CODE[code] ?? null
  }
  return null
}
