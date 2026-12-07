// Every Antigravity chat runs `agy acp`: on agy's own home and login for a Google account, or on a
// home Topo owns (`--gemini-dir`) for any other method, and for chats Topo's retired server started.

import { join } from 'node:path'
import { homedir } from 'node:os'
import type { AcpLaunchSpec } from '../acp/launch/acp-launch-contract'
import type { AcpSessionModelDiscovery } from '../acp/discovery/acp-model-discovery-policy'
import {
  antigravityAgyTopoHomeRevision,
  antigravityChatRunsOnAgyHome,
  onAntigravityAgyTopoHomeChanged
} from './antigravity-chat-route'
import { TOPO_ACP_CLIENT_INFO } from '../acp/launch/acp-client-info'
import { windowsLocalAppDataBinDirectories } from '../acp/launch/acp-windows-install-directories'
import {
  ANTIGRAVITY_ACP_DIALECT,
  ANTIGRAVITY_AGY_TOPO_HOME_DIALECT
} from '../acp/acp-dialects/antigravity-dialect'
import type { AgentSessionAccountHome } from '../../shared/agent-session/lifecycle/agent-session-account-home'
import {
  agyTopoHomeArgs,
  antigravityAgyTopoAccount,
  antigravityAgyTopoAccountHome,
  antigravityLegacyTopoAccount,
  antigravityTopoHomeFolder,
  ANTIGRAVITY_AGY_CHAT_HOME_FOLDER
} from './antigravity-agy-topo-home'
import {
  resumeInvocationFromOptions,
  type StructuredAgentSessionHistory
} from '../native-chat/structured-agent-cli-conversations'
import { ANTIGRAVITY_TRANSCRIPT_IMPORT } from './antigravity-transcript-import'
import { agentSessionSignInFor } from '../../shared/agent-session/lifecycle/agent-session-sign-in'
import { scrubAgyTopoHomeEnvironment } from './antigravity-agy-topo-home-environment'
import { ANTIGRAVITY_LAUNCH_GATE } from './antigravity-chat-account'
import { discardAgyListingSession } from './agy-listing-session-discard'
import {
  AGY_SKIP_PERMISSIONS_FLAG,
  ANTIGRAVITY_HOST_ACP_MINIMUM_VERSION,
  antigravityHostAccountHome,
  isAntigravityHostAccountHome
} from './antigravity-host-acp'

// Chats and terminals share agy's conversation store when a chat runs the host's `agy acp`. A bare
// `-c` is not refused: Topo-home chats live elsewhere, so it would block agy for every Chat user.
const ANTIGRAVITY_SESSION_HISTORY: StructuredAgentSessionHistory = {
  rowAgents: ['antigravity'],
  rowSessionId: (link) => link.handle.nativeId,
  // agy parses Go flags, so a single dash and `--flag=value` spell the same option.
  parseResumeArgs: (args) =>
    resumeInvocationFromOptions(args, {
      targetless: [],
      markers: ['--conversation', '-conversation']
    })
}

// An alternate-case updater flag on Windows would shadow the configured uppercase entry. A
// GEMINI_API_KEY is left alone: agy uses it only where its own settings pick a key provider.
function scrubAgyHostEnvironment(
  env: Record<string, string>,
  inherited: NodeJS.ProcessEnv
): string[] {
  if (process.platform !== 'win32') {
    return []
  }
  const removed = [...new Set([...Object.keys(env), ...Object.keys(inherited)])].filter(
    (key) =>
      key.toUpperCase() === 'AGY_CLI_DISABLE_AUTO_UPDATE' && key !== 'AGY_CLI_DISABLE_AUTO_UPDATE'
  )
  for (const key of removed) {
    delete env[key]
  }
  return removed
}

// A session lists what a chat is offered; `agy models` can return a shorter fallback list.
const AGY_SESSION_MODEL_DISCOVERY: AcpSessionModelDiscovery = {
  kind: 'session',
  listingNamesConfiguredModel: false,
  inPrivateFolder: true,
  discardSession: discardAgyListingSession
}

// agy on its own home uses agy's own sign-in and history; Topo neither signs it in nor out there.
const ANTIGRAVITY_AGY_LAUNCH_SPEC = {
  agent: 'antigravity',
  command: 'agy',
  ignoreAgentCommandSetting: true,
  args: ({ fullAccess }) => ['acp', ...(fullAccess ? [AGY_SKIP_PERMISSIONS_FLAG] : [])],
  // agy 1.5.1 and later offer every model to any client, and Topo requires a newer agy.
  clientInfo: TOPO_ACP_CLIENT_INFO,
  // Match terminal and quota launches: a background updater steals focus on Windows (#27390)
  // and can replace agy mid-probe.
  env: { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' },
  scrubEnvironment: scrubAgyHostEnvironment,
  dialect: { ...ANTIGRAVITY_ACP_DIALECT, signInAccount: 'system' },
  loginCommand: agentSessionSignInFor('antigravity')?.loginCommand ?? [],
  modelDiscovery: AGY_SESSION_MODEL_DISCOVERY,
  account: {
    pin: { accountHomeVariable: 'GEMINI_HOME' },
    resolve: async ({ launchEnv }) =>
      antigravityHostAccountHome(launchEnv.HOME ?? launchEnv.USERPROFILE ?? homedir()),
    environment: (home, env) => {
      if (!isAntigravityHostAccountHome(home)) {
        throw new Error("this chat runs on the host's agy")
      }
      return env
    }
  },
  minimumVersions: [ANTIGRAVITY_HOST_ACP_MINIMUM_VERSION],
  installDirectories: ({ env, homePath }) => [
    ...(process.platform === 'win32'
      ? windowsLocalAppDataBinDirectories(env, homePath, 'agy')
      : []),
    join(homePath, '.local', 'bin')
  ],
  // agy has no full-access mode, so its launch flag grants it; plan approvals still reach the chat.
  permissionModeConfig: {
    values: { ask: 'default', 'accept-edits': 'accept-edits', 'full-access': 'default' },
    fullAccessAtLaunch: true
  },
  // `agy` runs text after `/compact` as another turn, so leave compactionInstructions off.
  compaction: true,
  transcriptImport: ANTIGRAVITY_TRANSCRIPT_IMPORT,
  sessionHistory: ANTIGRAVITY_SESSION_HISTORY,
  privateTempDirectory: true,
  // `session/load` replays the whole conversation, which the chat already holds.
  resumePreference: 'resume',
  launchGate: ANTIGRAVITY_LAUNCH_GATE,
  keepsEverySession: true
} satisfies AcpLaunchSpec

// agy on a home Topo owns: the saved method's settings.json and credential, apart from agy's own
// settings. agy's Google login still serves it (shared keyring, or a copy of its login file).
const ANTIGRAVITY_AGY_TOPO_HOME_LAUNCH_SPEC: AcpLaunchSpec = {
  ...ANTIGRAVITY_AGY_LAUNCH_SPEC,
  readsAntigravityChatAuth: true,
  scrubEnvironment: scrubAgyTopoHomeEnvironment,
  dialect: ANTIGRAVITY_AGY_TOPO_HOME_DIALECT,
  account: antigravityAgyTopoAccount
}

/** The Topo-home spec for one home: agy is pointed at it on every launch. */
function agyTopoHomeSpec(home: AgentSessionAccountHome): AcpLaunchSpec | null {
  const folder = antigravityTopoHomeFolder(home)
  if (!folder) {
    return null
  }
  return {
    ...ANTIGRAVITY_AGY_TOPO_HOME_LAUNCH_SPEC,
    account:
      folder === ANTIGRAVITY_AGY_CHAT_HOME_FOLDER
        ? antigravityAgyTopoAccount
        : antigravityLegacyTopoAccount,
    args: (options) => [...ANTIGRAVITY_AGY_LAUNCH_SPEC.args(options), ...agyTopoHomeArgs(home)]
  }
}

export const ANTIGRAVITY_LAUNCH_SPEC = {
  ...ANTIGRAVITY_AGY_LAUNCH_SPEC,
  hostBackend: {
    spec: ANTIGRAVITY_AGY_LAUNCH_SPEC,
    pins: (home) => isAntigravityHostAccountHome(home) || antigravityTopoHomeFolder(home) !== null,
    ownLogin: isAntigravityHostAccountHome,
    followsSelectionBeforeFirstTurn: true,
    specFor: agyTopoHomeSpec,
    otherSpecs: [ANTIGRAVITY_AGY_TOPO_HOME_LAUNCH_SPEC],
    // The saved method alone picks the home, so nothing here waits on agy.
    select: async (input) =>
      antigravityChatRunsOnAgyHome(input.settings.antigravityChatAuth)
        ? antigravityHostAccountHome(input.homePath)
        : antigravityAgyTopoAccountHome(input.stateDirectory),
    // A key coming or going decides whether key chats and their listings run.
    selectionRevision: antigravityAgyTopoHomeRevision,
    onSelectionChanged: onAntigravityAgyTopoHomeChanged
  }
} satisfies AcpLaunchSpec
