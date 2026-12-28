import { expect, it } from 'vitest'
import { pushTestDatabaseUrl } from './push-test-database-url.test-fixture.js'

it('refuses to run tests on anything but a local test database', () => {
  const local = 'postgres://postgres@127.0.0.1:55440'
  expect(pushTestDatabaseUrl(`${local}/topo_push_test`)).toBe(`${local}/topo_push_test`)
  for (const url of [
    `${local}/topo_auth`,
    'postgres://postgres@db.example.com/topo_push_test',
    `${local}/topo_push_test?host=db.example.com`
  ]) {
    expect(() => pushTestDatabaseUrl(url)).toThrow('push_tests_need')
  }
})
