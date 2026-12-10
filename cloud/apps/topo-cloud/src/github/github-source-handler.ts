// GitHub's entry in connector-source-handlers.ts: its replies, verbs and linked people.
import type { ConnectorSourceHandler } from '../connector/connector-source-handlers'
import { actOnGitHub, githubCapabilities, githubPlaces, isGitHubInput } from './github-actions'
import { githubAppConfig } from './github-app-config'
import { deleteGitHubLinks, readGitHubLinks } from './github-links'
import { replyOnGitHub } from './github-replies'

// GitHub's people are in no workspace (connector-links-contract.ts on the desktop).
export const GITHUB_LINK_WORKSPACE = 'github.com'

export function githubSourceHandler(): ConnectorSourceHandler | null {
  const config = githubAppConfig()
  if (!config) {
    return null
  }
  return {
    reply: (caller, body) => replyOnGitHub(config, caller, body),
    claimsInput: isGitHubInput,
    act: (caller, request) => actOnGitHub(config, caller, request),
    capabilities: async () => githubCapabilities(),
    places: (caller, botId) => githubPlaces(config, caller, botId),
    links: async (userId) =>
      (await readGitHubLinks(userId)).map((link) => ({
        source: 'github' as const,
        workspaceId: GITHUB_LINK_WORKSPACE,
        workspaceName: '',
        userId: link.githubUserId,
        name: link.login,
        linkedAt: link.linkedAt
      })),
    unlink: async (userId, workspaceId, linkUserId) =>
      workspaceId === GITHUB_LINK_WORKSPACE && (await deleteGitHubLinks(userId, linkUserId))
  }
}
