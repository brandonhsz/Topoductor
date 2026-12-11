/** Desktop sections the phone's bottom bar and Más open, run on the host they name; spread into the
 *  execution-host routes. */
export const MOBILE_DESKTOP_PARITY_RPC_METHODS = [
  // Workflows: the runs list, a run's steps, its «Tu turno» answer and Stop.
  'harness.flows.list',
  'harness.runs.list',
  'harness.runs.get',
  'harness.runs.answer',
  'harness.runs.stop',
  // Second Brain: pages, the approval inbox, verify and forget.
  'brain.pages',
  'brain.read',
  'brain.search',
  'brain.inbox.list',
  'brain.inbox.decide',
  'brain.verify',
  'brain.forget',
  'brain.searchMisses',
  // Plugins: the installed list and its on/off switch.
  'plugins.list',
  'plugins.setEnabled',
  // Artifacts published from this Topo account.
  'artifacts.list',
  // Ports a workspace's processes listen on, and stopping one.
  'workspacePorts.scanHost',
  'workspacePorts.killHost'
] as const
