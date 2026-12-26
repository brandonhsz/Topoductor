import type { HandlerGroup } from './handler-group-manifest'

export const FILE_PULL_HANDLER_GROUP: HandlerGroup = {
  name: 'file-pull',
  keys: ['file pull'],
  load: async () => (await import('../files/file-pull.js')).FILE_PULL_HANDLERS
}

export const GITHUB_SIGN_IN_HANDLER_GROUP: HandlerGroup = {
  name: 'github-sign-in',
  keys: ['github login'],
  load: async () => (await import('../accounts/github-sign-in.js')).GITHUB_SIGN_IN_HANDLERS
}
