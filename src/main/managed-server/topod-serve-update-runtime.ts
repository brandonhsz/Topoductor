// Plain-Node runtime entrypoint loaded by `topo serve --supervise` update helpers after electron-vite replaces out/main.
export { evaluateTopodActivation } from './activation/topod-activation-gate'
export {
  resolveTopodActivationReadinessTimeout,
  withTopodActivationLock
} from './activation/topod-activation-lock'
export {
  TOPOD_ACTIVATION_FILENAME,
  withActivatedVersion
} from './activation/topod-activation-record'
export { TOPOD_ACTIVATION_TRANSACTION_DIRNAME } from './activation/topod-activation-transaction'
export { captureTopodActivationSnapshot } from './activation/topod-activation-snapshot-capture'
export {
  readTopodCandidateProcess,
  topodCandidateWasLastOwner,
  stopRecordedTopodCandidate
} from './activation/topod-foreground-candidate-process'
export { putTransactionIncumbentBack } from './activation/topod-transaction-incumbent'
export {
  readTopodActivationRecord,
  readTopodActivationRecordStrict,
  writeTopodActivationRecord
} from './activation/topod-activation-record-store'
export {
  moveTopodRecordToNode,
  noteTopodBunFailure,
  readTopodRuntimeFallbackState
} from './activation/topod-runtime-fallback-store'
export { recoverInterruptedTopodActivation } from './activation/topod-activation-recovery'
export { writeTopodActivationTransaction } from './activation/topod-activation-transaction-store'
export {
  createTopodActivationTransaction,
  withTopodActivationCandidateProcess,
  withTopodActivationCandidateReady,
  withTopodActivationIncumbentStopped,
  withTopodActivationSnapshot
} from './activation/topod-activation-transaction-transitions'
export {
  initTopodHeldFenceTokenFile,
  TOPOD_HELD_FENCE_TOKENS_FILE_NAME
} from './activation/topod-held-fence-tokens'
export { topodSnapshotPath, recoverTopodIncumbent } from './activation/topod-incumbent-recovery'
export { TOPOD_EXIT_CONFIGURATION } from '../topod/serve-startup/topod-configuration-exit'
export { TOPOD_SHUTDOWN_DEADLINE_MS } from '../topod/host-lifecycle/managed-stop/topod-stop-deadlines'
export { resolveTopodSlotIdentity } from './activation/topod-recovery-slot'
export { rollBackUnchangedTopodActivation } from './activation/topod-unchanged-state-rollback'
export { topodSnapshotsRoot } from './host-state/topod-snapshot-room'
export { execTopodStateMutationOr } from './host-state/topod-state-mutation-exec'
export {
  captureTopodStateSnapshotCommand,
  topodSnapshotDirName,
  parseTopodSnapshotCapture
} from './host-state/topod-state-snapshot'
export { topodSnapshotFailureReason } from './host-state/topod-state-snapshot-space'
export { createLocalTopodHostTransport } from './install/topod-local-host-transport'
export { readRemoteTopodBuildHash } from './install/topod-remote-build-hash'
export { gcOldTopodVersions } from './install/cleanup/topod-remote-gc'
export { topodRemoteBaseDir } from './install/topod-remote-windows-node'
export { acquireProfileStateMaintenance } from '../persistence/profile-state/access/profile-state-access'
export { TOPOD_INSTALL_MODEL, remoteInstallVersionDirRegex } from './install/remote-install-model'
export { gcRemoteNodeRuntimeStore } from './install/cleanup/remote-node-runtime-store-gc'
export {
  computeRemoteInstallDir,
  isRemoteInstallComplete
} from './install/remote-versioned-install'
export { getRemoteHostPlatform } from '../ssh/remote-host/ssh-remote-platform'
