import {
  TOPOD_NODE_RUNTIME_DIR_PREFIX,
  TOPOD_NODE_RUNTIME_POSIX_EXECUTABLE,
  TOPOD_RUNTIMES_DIRNAME
} from '../../../shared/remote-runtime/topod-distribution/topod-artifacts'
import { TOPOD_STANDALONE_POSIX_EXECUTABLE } from '../../../shared/remote-runtime/topod-distribution/topod-standalone-executable'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { RELAY_REMOTE_DIR } from './remote-install-root'
import { TOPOD_MACHINE_HOMES_DIRNAME } from '../host-state/topod-machine-home'

const WSL_PINNED_RUNTIME_CACHE_DIR = '.cache/topo'

/** POSIX shell glob words for topod's pinned Node runtimes; machine homes may hold other architectures, so callers must self-test each match. */
export function topodPosixNodeRuntimeGlobs(): [string, string] {
  const store = `${RELAY_REMOTE_DIR}/${TOPOD_RUNTIMES_DIRNAME}/${TOPOD_NODE_RUNTIME_DIR_PREFIX}`
  const executable = `/${TOPOD_NODE_RUNTIME_POSIX_EXECUTABLE}`
  const machineStores = `${RELAY_REMOTE_DIR}/${TOPOD_MACHINE_HOMES_DIRNAME}/`
  return [
    `"$HOME"/${quotePosixShell(store)}*${quotePosixShell(executable)}`,
    `"$HOME"/${quotePosixShell(machineStores)}*/${quotePosixShell(store)}*${quotePosixShell(executable)}`
  ]
}

/** POSIX shell glob word for WSL's cached pinned Node runtime (`wsl-pinned-runtime.ts`). */
export function wslCachePosixNodeRuntimeGlob(): string {
  const store = `${WSL_PINNED_RUNTIME_CACHE_DIR}/${TOPOD_RUNTIMES_DIRNAME}/${TOPOD_NODE_RUNTIME_DIR_PREFIX}`
  const executable = `/${TOPOD_NODE_RUNTIME_POSIX_EXECUTABLE}`
  return `"$HOME"/${quotePosixShell(store)}*${quotePosixShell(executable)}`
}

/** POSIX shell glob words for installed standalone Bun `topod` slots (used by stdio bridge when no Node store is present). */
export function topodPosixStandaloneBinaryGlobs(): [string, string] {
  const base = `${RELAY_REMOTE_DIR}/`
  const executable = `/${TOPOD_STANDALONE_POSIX_EXECUTABLE}`
  const machineStores = `${RELAY_REMOTE_DIR}/${TOPOD_MACHINE_HOMES_DIRNAME}/`
  return [
    `"$HOME"/${quotePosixShell(base)}*${quotePosixShell(executable)}`,
    `"$HOME"/${quotePosixShell(machineStores)}*/${quotePosixShell(base)}*${quotePosixShell(executable)}`
  ]
}
