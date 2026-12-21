import { beforeEach, expect, it, vi } from 'vitest'
import { createInMemoryAsyncStorage } from '../test-support/in-memory-async-storage'
import { isHomeProjectOpen, loadHomeProjectFolds, saveHomeProjectFolds } from './home-project-folds'

let storage = createInMemoryAsyncStorage()

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (key: string) => storage.getItem(key),
    setItem: (key: string, value: string) => storage.setItem(key, value)
  }
}))

beforeEach(() => {
  storage = createInMemoryAsyncStorage()
})

it('folds several projects and opens a lone one until the user chooses', async () => {
  const untouched = await loadHomeProjectFolds()
  expect(isHomeProjectOpen(untouched, 'web', 3)).toBe(false)
  expect(isHomeProjectOpen(untouched, 'web', 1)).toBe(true)

  await saveHomeProjectFolds({ web: true, api: false })
  const chosen = await loadHomeProjectFolds()
  expect(isHomeProjectOpen(chosen, 'web', 3)).toBe(true)
  expect(isHomeProjectOpen(chosen, 'api', 1)).toBe(false)
})
