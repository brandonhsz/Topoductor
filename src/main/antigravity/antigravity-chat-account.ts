import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { durableWriteTempPath, writeFileDurableIfCurrent } from '../filesystem/durable-file-write'
import type {
  AntigravityChatAuth,
  AntigravityChatSignInState
} from '../../shared/antigravity-account-types'
import { RevisionedState } from '../runtime/events/revisioned-state'
import { AcpLaunchGate } from '../acp/launch/acp-launch-gate'
import { ANTIGRAVITY_ACP_HOME } from '../../shared/antigravity-session-origin'
import { resolveAgentPlatformProject } from './antigravity-agent-platform-project'
import {
  resolveAntigravityChatAuthConfig,
  type AntigravityChatAuthConfig
} from '../../shared/antigravity-chat-auth-config'
import { antigravityBrowserHelperWorks } from './antigravity-browser-helper'
import { antigravityUserHome, linkAntigravityUserSkills } from './antigravity-chat-user-skills'
import type { AcpAgentConnection } from '../acp/process/acp-agent-connection'
import { hostFolderAccountBinding } from '../acp/launch/acp-account-binding'
import { ProviderAcquisitionStarts } from '../provider-process/provider-acquisition-starts'
import { ANTIGRAVITY_CHAT_HOME_FOLDER } from './antigravity-chat-home'

type SignInOwner = Pick<AcpAgentConnection, 'close' | 'onExit' | 'exited'>

const retained = new ProviderAcquisitionStarts<SignInOwner>()

const folder = hostFolderAccountBinding('GEMINI_HOME', ANTIGRAVITY_CHAT_HOME_FOLDER, [
  ANTIGRAVITY_ACP_HOME
])

export const ANTIGRAVITY_LAUNCH_GATE = new AcpLaunchGate('Antigravity')

/** The message is suitable for display without further translation. */
export class AntigravitySignInSentence extends Error {}

export class AntigravitySignInCloseUnprovenError extends AntigravitySignInSentence {
  constructor() {
    super('Antigravity sign-in could not be stopped. Try signing in or starting the chat again.')
  }
}

type AntigravityOwnedSignIn = Omit<AntigravityChatSignInState, 'flowId'> & {
  flowId: string
  owner: string
}

/** agy's sign-in as Topo last saw it, and the one in-app sign-in running on this host; its
 *  revision tells every surface to read again. */
export const antigravityChatSignIn = new RevisionedState<{
  auth: AntigravityChatAuth
  flow: AntigravityOwnedSignIn | null
  invalidation?: number
}>({ auth: 'unknown', flow: null })

async function gcpProjection(
  auth: AntigravityChatAuthConfig,
  env: Readonly<Record<string, string>>
): Promise<{ gcp?: { project: string; location: string } }> {
  if (auth.method === 'oauth-business') {
    return { gcp: { project: auth.gcpProject, location: auth.gcpLocation } }
  }
  if (auth.method !== 'agent-platform') {
    return {}
  }
  const { project, location } = await resolveAgentPlatformProject(auth, env)
  if (!project) {
    throw new AntigravitySignInSentence(
      'Google Agent Platform needs a Google Cloud project. Run `gcloud config set project <id>` or enter one in Settings.'
    )
  }
  return { gcp: { project, location } }
}

/** Writes the chat home's `settings.json` for `auth`, which agy reads to pick the
 *  sign-in method (and gcloud's project); an unchanged file is left alone. */
export async function writeAntigravityChatSettings(
  home: string,
  auth: AntigravityChatAuthConfig,
  env: Readonly<Record<string, string>>,
  assertCurrent?: () => void
): Promise<void> {
  const path = join(home, ANTIGRAVITY_ACP_HOME, 'settings.json')
  const projection = JSON.stringify({
    auth: { type: auth.method },
    ...(await gcpProjection(auth, env))
  })
  // Unchanged settings cost no durable write, so a listing or a start mostly writes nothing.
  if ((await readFile(path, 'utf8').catch(() => null)) === projection) {
    return
  }
  try {
    await writeFileDurableIfCurrent(
      durableWriteTempPath(path),
      path,
      projection,
      () => {
        assertCurrent?.()
        return true
      },
      0o600
    )
  } catch (cause) {
    assertCurrent?.()
    throw new AntigravitySignInSentence(
      'Antigravity account settings could not be prepared. Check that Topo can write its data folder and try again.',
      { cause }
    )
  }
}

export function answerAntigravityChatAuth(signedIn: boolean): void {
  const shown = antigravityChatSignIn.get().value
  const auth = signedIn ? 'signedIn' : 'signedOut'
  if (shown.auth !== auth) {
    antigravityChatSignIn.set({ ...shown, auth })
  }
}

// Every credential writer retries the exact retained child before preparing its account.
export const antigravityChatAccount = {
  ...folder,
  prepare: async (
    env: Readonly<Record<string, string>>,
    config?: AntigravityChatAuthConfig,
    assertCurrent?: () => void
  ): Promise<void> => {
    const auth = resolveAntigravityChatAuthConfig(config)
    const home = env.GEMINI_HOME
    if (!home) {
      throw new Error('GEMINI_HOME is not set')
    }
    if (!(await retained.stopFailed(home))) {
      throw new AntigravitySignInCloseUnprovenError()
    }
    if (!(await antigravityBrowserHelperWorks())) {
      throw new AntigravitySignInSentence(
        "Antigravity's sign-in link can't be captured on this host. Restart Topo and try again."
      )
    }
    await folder.prepare?.(env)
    await linkAntigravityUserSkills(home, antigravityUserHome(env))
    const path = join(home, ANTIGRAVITY_ACP_HOME, 'settings.json')
    const projection = {
      auth: { type: auth.method },
      ...(auth.method === 'oauth-business'
        ? { gcp: { project: auth.gcpProject, location: auth.gcpLocation } }
        : {})
    }
    try {
      await writeFileDurableIfCurrent(
        durableWriteTempPath(path),
        path,
        JSON.stringify(projection),
        () => {
          assertCurrent?.()
          return true
        },
        0o600
      )
    } catch (cause) {
      assertCurrent?.()
      throw new AntigravitySignInSentence(
        'Antigravity account settings could not be prepared. Check that Topo can write its data folder and try again.',
        { cause }
      )
    }
  }
}

export async function closeAntigravitySignInOwner(
  home: string,
  connection: SignInOwner
): Promise<void> {
  if (!(await connection.close().catch(() => false)) && !connection.exited) {
    retained.retainFailed(home, connection)
    ANTIGRAVITY_LAUNCH_GATE.retain(connection)
    throw new AntigravitySignInCloseUnprovenError()
  }
}
