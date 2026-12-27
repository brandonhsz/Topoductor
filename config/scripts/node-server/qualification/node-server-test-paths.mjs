export const REQUIRED_TEST_INPUTS_ENV = 'TOPO_REQUIRED_TEST_INPUTS'

export function nodeServerTestPaths() {
  return [
    'src/main/persistence/profile-state',
    'src/main/sqlite',
    // The topod server's identity and stop path, which Windows SSH hosts rely on.
    'src/main/topod/instance-lock/topod-instance-lock.test.ts'
  ]
}
