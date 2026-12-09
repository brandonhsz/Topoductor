import { expect, it } from 'vitest'
import type { RuntimeStore } from '../../runtime/construction/runtime-store-contract'
import { isWslDistroStillUsedByProjects } from './wsl-distro-still-used'

function storeWith(paths: string[], folderPaths: string[] = []): RuntimeStore {
  const repos = paths.map((path, index) => ({ id: `r${index}`, path }))
  const folders = folderPaths.map((folderPath, index) => ({ id: `f${index}`, folderPath }))
  const stub = { getRepos: () => repos, getFolderWorkspaces: () => folders }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the check reads only these two lists; no repo here has a project runtime.
  return stub as unknown as RuntimeStore
}

it('is true while a local project lives in the distro, and false once the last one is removed', () => {
  expect(
    isWslDistroStillUsedByProjects(
      storeWith(['\\\\wsl.localhost\\topo-qa-f4\\home\\qa\\proj', 'C:\\work\\app']),
      'TOPO-QA-F4'
    )
  ).toBe(true)
  expect(isWslDistroStillUsedByProjects(storeWith(['C:\\work\\app']), 'topo-qa-f4')).toBe(false)
})

it('counts a folder workspace in the distro even when no repo project is there', () => {
  expect(
    isWslDistroStillUsedByProjects(
      storeWith(['C:\\work\\app'], ['\\\\wsl.localhost\\topo-qa-f4\\home\\qa\\notes']),
      'topo-qa-f4'
    )
  ).toBe(true)
  expect(
    isWslDistroStillUsedByProjects(
      storeWith([], ['\\\\wsl.localhost\\topo-qa-other\\home\\qa\\notes']),
      'topo-qa-f4'
    )
  ).toBe(false)
})
