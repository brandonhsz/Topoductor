/** Session tab routes; spread into the execution-host routes because tabs live on the workspace's host. */
export const MOBILE_SESSION_TAB_RPC_METHODS = [
  'session.tabs.activate',
  'session.tabs.close',
  'session.tabs.closeLifecycle',
  'session.tabs.createTerminal',
  'session.tabs.list',
  'session.tabs.openFile',
  'session.tabs.terminalShellChoices',
  'session.tabs.listAll',
  'session.tabs.move',
  'session.tabs.reopenClosed',
  'session.tabs.subscribe',
  'session.tabs.subscribeAll',
  'session.tabs.unsubscribe',
  'session.tabs.unsubscribeAll'
] as const
