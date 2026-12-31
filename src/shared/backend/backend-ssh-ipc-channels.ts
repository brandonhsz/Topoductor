/** Renderer requests the SSH application serves; the desktop adapter registers each one. */
export const SSH_APPLICATION_REQUESTS = [
  'ssh:listTargets',
  'ssh:listRemovedTargetLabels',
  'ssh:addTarget',
  'ssh:updateTarget',
  'ssh:removeTarget',
  'ssh:checkRemoveTarget',
  'ssh:removeTargetWithProjects',
  'ssh:importConfig',
  'ssh:listConfigHosts',
  'ssh:resolveConfigHost',
  'ssh:connect',
  'ssh:disconnect',
  'ssh:getState',
  'ssh:needsPassphrasePrompt',
  'ssh:testConnection',
  'ssh:addPortForward',
  'ssh:ensurePortForward',
  'ssh:updatePortForward',
  'ssh:removePortForward',
  'ssh:listPortForwards',
  'ssh:listUnrestoredPortForwards',
  'ssh:removeSavedPortForward',
  'ssh:listDetectedPorts'
] as const

// Enable with saved-server streams in #90223 so windows never retry unsupported subscriptions.
export const BACKEND_SAVED_SERVERS_ENABLED = false

const savedServerRequests = [
  'runtimeEnvironments:list',
  'runtimeEnvironments:desktopCreatedChatIds',
  'runtimeEnvironments:resolve',
  'runtimeEnvironments:bindTeammateView',
  'runtimeEnvironments:remove',
  'runtimeEnvironments:disconnect',
  'runtimeEnvironments:connect',
  'runtimeEnvironments:listPortForwards',
  'runtimeEnvironments:addPortForward',
  'runtimeEnvironments:updatePortForward',
  'runtimeEnvironments:removePortForward',
  'runtimeEnvironments:ensurePortForward',
  'runtimeEnvironments:wslHostSharesLoopback',
  'runtimeEnvironments:endPortForwardSession',
  'runtimeEnvironments:takeRestoredPortForwardMoves',
  'runtimeEnvironments:getStatus',
  'runtimeEnvironments:getStatusSnapshots',
  'runtimeEnvironments:listRelayedWslHosts',
  'runtimeEnvironments:call',
  'runtimeEnvironments:linkSshAccess',
  'runtimeEnvironments:unlinkSshAccess',
  'runtimeEnvironments:deployTopod',
  'runtimeEnvironments:getTopodStatus',
  'runtimeEnvironments:updateTopod',
  'runtimeEnvironments:rollbackTopod',
  'runtimeEnvironments:recoverTopod',
  'runtimeEnvironments:restartTopod',
  'runtimeEnvironments:reclaimTopodStaleLock',
  'runtimeEnvironments:stopTopod',
  'runtimeEnvironments:cancelTopodStop',
  'runtimeEnvironments:forgetTopod',
  'runtimeEnvironments:convertSshHostToManagedTopod',
  'runtimeEnvironments:listPendingTopodMigrations',
  'runtimeEnvironments:previewTopodDeltaMove',
  'runtimeEnvironments:moveTopodDelta',
  'runtimeEnvironments:keepTopodServerVersion',
  'runtimeEnvironments:allowTopodMoveLeavingBehind'
] as const

const savedServerEvents = [
  'runtimeEnvironments:catalogChanged',
  'runtimeEnvironments:relayedWslHostListStale',
  'runtimeEnvironments:portForwardsChanged',
  'runtimeEnvironments:statusChanged',
  'runtimeEnvironments:sharedControlDiagnostics'
] as const

export const BACKEND_SSH_IPC_INVOKE_CHANNELS = [
  ...SSH_APPLICATION_REQUESTS,
  'ssh:browseDir',
  'ssh:submitCredential',
  ...(BACKEND_SAVED_SERVERS_ENABLED ? savedServerRequests : []),
  'runtimeEnvironments:retryConnectionsNow'
] as const

export const BACKEND_SSH_HOST_SEND_CHANNELS = [
  'ssh:state-changed',
  'ssh:target-removed',
  'ssh:port-forwards-changed',
  'ssh:credential-request',
  'ssh:credential-resolved',
  ...(BACKEND_SAVED_SERVERS_ENABLED ? savedServerEvents : [])
] as const
