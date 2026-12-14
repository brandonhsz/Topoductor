import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // Each file owns a fresh SQLite database through process env; files must not share a process.
    pool: 'forks',
    testTimeout: 20_000
  }
})
