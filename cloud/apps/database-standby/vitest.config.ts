import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: { name: 'database-standby', include: ['src/**/*.test.ts'], testTimeout: 15_000 }
})
