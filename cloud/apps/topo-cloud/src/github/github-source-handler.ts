// GitHub's entry in connector-source-handlers.ts: its replies, verbs and linked people.
import type { ConnectorSourceHandler } from '../connector/connector-source-handlers'
import { isGitHubInput } from './github-action-targets'
import { actOnGitHub, githubCapabilities, githubPlaces } from './github-actions'
import { githubAppConfig, type GitHubAppConfig } from './github-app-config'
import { GITHUB_CLOUD_FEATURES } from './github-cloud-features'
import { deleteGitHubLinks, readGitHubLinks } from './github-links'
import { replyOnGitHub } from './github-replies'

// GitHub's people are in no workspace (connector-links-contract.ts on the desktop).
export const GITHUB_LINK_WORKSPACE = 'github.com'

// Only called once enabled() said the app is configured.
function config(): GitHubAppConfig {
  const found = githubAppConfig()
  if (!found) {
    throw new Error('GitHub is off on this Topo Cloud')
  }
  return found
}

export const githubSourceHandler: ConnectorSourceHandler = {
  enabled: (env) => githubAppConfig(env) !== null,
  features: GITHUB_CLOUD_FEATURES,
  reply: (caller, body) => replyOnGitHub(config(), caller, body),
  ownsActionInput: isGitHubInput,
  act: (caller, request) => actOnGitHub(config(), caller, request),
  capabilities: async () => [githubCapabilities()],
  places: (caller, botId) => githubPlaces(config(), caller, botId),
  links: {
    list: async (caller) =>
      (await readGitHubLinks(caller.userId)).map((link) => ({
        source: 'github' as const,
        workspaceId: GITHUB_LINK_WORKSPACE,
        workspaceName: '',
        userId: link.githubUserId,
        name: link.login,
        linkedAt: link.linkedAt
      })),
    unlink: async (caller, workspaceId, userId) =>
      workspaceId === GITHUB_LINK_WORKSPACE && (await deleteGitHubLinks(caller.userId, userId))
  }
}
