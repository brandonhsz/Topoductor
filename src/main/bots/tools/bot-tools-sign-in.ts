import type { RpcCallerIdentity } from '../../runtime/rpc/callers/rpc-caller-identity'
// Signing a bot's own tool in: the agent's CLI names the page to open and waits on its own localhost
// callback, which a browser on another computer can't reach, so the address it ended on can be pasted back.
import { BotFailureError } from '#shared/bots/core/bot-failure-copy'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { lazyZodSchema } from '#shared/schema/lazy-zod-schema'
import { pastedReturnAddress } from '#shared/pasted-return-address'
import { sliceTailAtCodeUnitLimit } from '#shared/text/surrogate-safe-text-slice'
import type { BotToolServer } from '#shared/bot-tools'
import { codexThread, codexToolProblems, isTakenByCodexStdio } from './bot-tools-codex'
import { redactBotToolText } from './bot-tool-redaction'
import { readBotToolServers } from './bot-tools-file'
import {
  codexSession,
  codexStdioToolNames,
  hasBotToolsCli,
  type BotToolsCli,
  type BotToolsHome
} from './bot-tools-host'
import { claudeSignInFolder } from './bot-tools-claude-sign-in-folder'
import { cliWithLaunchTools } from './bot-launch-tools'
import { advanceBotToolsEpoch } from './bot-tools-revision'

const LoginStarted = lazyZodSchema(() => z.object({ authorizationUrl: z.string() }))

// Time to finish signing in in the browser.
const SIGN_IN_TIMEOUT_MS = 600_000
const LINK_WAIT_MS = 30_000

type BotToolSignInStatus = 'pending' | 'done' | 'failed' | 'none'

type SignIn = {
  /** Where it waits for the browser, so a pasted address goes only there. */
  callback: string | null
  status: Exclude<BotToolSignInStatus, 'none'>
}

// The latest sign-in per bot and tool; its CLI reports the outcome, so watching it runs nothing.
const signIns = new Map<string, SignIn>()
const signInKey = (botId: string, name: string) => `${botId}\0${name}`

const BOT_TOOL_CALLBACK_FETCH_TIMEOUT_MS = 15_000
const LOOPBACK_CALLBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])

function isLoopbackCallbackUrl(url: URL): boolean {
  return (
    url.protocol === 'http:' &&
    LOOPBACK_CALLBACK_HOSTS.has(url.hostname) &&
    !url.username &&
    !url.password
  )
}

function callbackOf(authorizationUrl: string | null): string | null {
  if (!authorizationUrl) {
    return null
  }
  try {
    // Reject server-planted duplicate redirect_uri parameters and non-loopback callbacks.
    const uris = new URL(authorizationUrl).searchParams.getAll('redirect_uri')
    if (uris.length !== 1) {
      return null
    }
    const callbackUrl = new URL(uris[0]!)
    return isLoopbackCallbackUrl(callbackUrl) ? callbackUrl.href : null
  } catch {
    // A page with no callback of its own can't be finished by pasting.
    return null
  }
}

/** How the last sign-in this host started for the tool went; 'none' when it started none. */
export function botToolSignInStatus(botId: string, name: string): BotToolSignInStatus {
  return signIns.get(signInKey(botId, name))?.status ?? 'none'
}

/** Drops a removed tool's sign-in, or every one of a deleted bot's. */
export function forgetBotToolSignIns(botId: string, name?: string): void {
  for (const key of signIns.keys()) {
    if (name === undefined ? key.startsWith(`${botId}\0`) : key === signInKey(botId, name)) {
      signIns.delete(key)
    }
  }
}

/** A Claude too old to print its page opens a browser on its own Windows host, so a sign-in asked from
 *  another computer (a paired device or a teammate's Topo) is refused rather than opened there. */
function refuseHostBrowserSignIn(caller: RpcCallerIdentity | undefined): void {
  if (caller?.kind === 'paired-device') {
    throw new Error('This tool signs in on the computer the agent runs on. Sign in to it there.')
  }
}

/**
 * Starts a tool's browser sign-in and answers with the page to open once the CLI names it; the CLI
 * keeps waiting for the browser on this host. Null: the CLI opened the browser itself.
 */
export async function connectBotTool(
  botId: string,
  name: string,
  resolveCli: () => Promise<BotToolsHome>,
  caller?: RpcCallerIdentity
): Promise<{ authorizationUrl: string | null }> {
  // Pending from the start, replacing any earlier try: the CLI can take seconds to name its page,
  // and a client waiting on this must not read an earlier try's outcome, or none, meanwhile.
  const signIn: SignIn = { callback: null, status: 'pending' }
  signIns.set(signInKey(botId, name), signIn)
  const started = resolveCli().then(async (cli) => ({
    folder: cli.folder,
    ...(await startLogin(cli, name, caller))
  }))
  started.catch(() => {
    signIn.status = 'failed'
  })
  const { authorizationUrl, finished, folder } = await started
  signIn.callback = callbackOf(authorizationUrl)
  void finished.then(
    (signedIn) => {
      signIn.status = signedIn ? 'done' : 'failed'
      if (signedIn) {
        // Open chats of this bot start again at their next turn to pick the sign-in up.
        advanceBotToolsEpoch(folder)
      }
    },
    () => {
      signIn.status = 'failed'
    }
  )
  return { authorizationUrl }
}

/**
 * Finishes a sign-in whose browser ran on another computer: the address it ended on names this
 * host's callback, which only this host can reach.
 */
export async function finishBotToolSignIn(
  cli: Pick<BotToolsHome, 'botId'>,
  name: string,
  address: string
): Promise<void> {
  const signIn = signIns.get(signInKey(cli.botId, name))
  const callback = signIn?.status === 'pending' ? signIn.callback : null
  let url: URL
  try {
    url = new URL(callback ? pastedReturnAddress(address, callback) : address.trim())
  } catch {
    throw new BotFailureError('toolSignInAddressIncomplete')
  }
  const expected = callback ? new URL(callback) : null
  if (
    !expected ||
    !isLoopbackCallbackUrl(expected) ||
    !isLoopbackCallbackUrl(url) ||
    url.origin !== expected.origin ||
    url.pathname !== expected.pathname ||
    !url.searchParams.get('code')
  ) {
    throw new BotFailureError('toolSignInAddressWrong')
  }
  const answer = await fetch(url, {
    redirect: 'manual',
    signal: AbortSignal.timeout(BOT_TOOL_CALLBACK_FETCH_TIMEOUT_MS)
  }).catch(() => null)
  await answer?.body?.cancel().catch(() => undefined)
  if (!answer || answer.status >= 400) {
    throw new BotFailureError('toolSignInEnded')
  }
}

async function startLogin(
  cli: BotToolsHome,
  name: string,
  caller: RpcCallerIdentity | undefined
): Promise<{ authorizationUrl: string | null; finished: Promise<boolean> }> {
  const servers = await readBotToolServers(cli.folder)
  const server = servers.find((entry) => entry.name === name)
  if (!server) {
    throw new BotFailureError('toolNotFound', { name })
  }
  if ('url' in server && server.credential) {
    throw new BotFailureError('toolNeedsNoSignIn', { name })
  }
  if (!hasBotToolsCli(cli)) {
    throw new BotFailureError('toolSignInAgentUnsupported', { name })
  }
  if (cli.agent === 'codex') {
    return codexLogin(cli, servers, server)
  }
  return claudeLogin(cli, servers, name, caller)
}

async function codexLogin(
  cli: BotToolsCli,
  servers: readonly BotToolServer[],
  server: BotToolServer
): Promise<{ authorizationUrl: string; finished: Promise<boolean> }> {
  const { name } = server
  const ownerStdioNames = await codexStdioToolNames(cli)
  // Its thread runs the owner's stdio server of that name instead, which has no sign-in.
  if (isTakenByCodexStdio(server, ownerStdioNames)) {
    throw new BotFailureError('toolNameTakenByCodexStdio', { name })
  }
  const link = Promise.withResolvers<string>()
  const launch = await cliWithLaunchTools(cli, servers)
  const login = codexSession(launch.cli, SIGN_IN_TIMEOUT_MS, async (rpc) => {
    const { threadId } = await codexThread(
      rpc,
      launch.cli,
      launch.tools,
      ownerStdioNames,
      (refused) => {
        if (refused === name) {
          throw new BotFailureError('toolNameTakenByCodexStdio', { name })
        }
      }
    )
    const started = await rpc.request('mcpServer/oauth/login', { name, threadId })
    const url = LoginStarted.safeParse(started).data?.authorizationUrl
    if (!url) {
      throw new BotFailureError('toolCodexNoSignInPage', { name })
    }
    link.resolve(url)
    // The session must stay up until the browser reaches its callback.
    return await waitUntil(SIGN_IN_TIMEOUT_MS, async () => {
      const answer = await rpc.request('mcpServerStatus/list', {
        threadId,
        serverName: name,
        detail: 'toolsAndAuthOnly'
      })
      return !codexToolProblems(answer, [name]).has(name)
    })
  })
  login.catch((error: unknown) => link.reject(error))
  return { authorizationUrl: await link.promise, finished: login }
}

async function waitUntil(timeoutMs: number, done: () => Promise<boolean>): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await done()) {
      return true
    }
    await delay(2_000)
  }
  return false
}

// Claude hands BROWSER the page; this writes it where Topo reads it and opens nothing.
const LINK_HELPER = `#!/bin/sh\nprintf '%s' "$1" > "$0.tmp" && mv "$0.tmp" "$0.link"\n`

/** Signs in through Claude's own page. Windows has no sh for the link helper, so Claude is asked to
 *  print the page there; one too old for that opens the browser itself. */
async function claudeLogin(
  cli: BotToolsCli,
  servers: readonly BotToolServer[],
  name: string,
  caller: RpcCallerIdentity | undefined
): Promise<{ authorizationUrl: string | null; finished: Promise<boolean> }> {
  const folder = await claudeSignInFolder(cli, servers)
  const login = await runClaudeLogin(
    cli,
    folder,
    servers,
    name,
    process.platform === 'win32' ? 'printed' : 'helper'
  )
  if (login) {
    return login
  }
  refuseHostBrowserSignIn(caller)
  const { finished } = await spawnClaudeLogin(cli, folder, [name], {}, 120)
  return { authorizationUrl: null, finished }
}

/** `claude mcp login` needs a terminal; it waits on its own localhost callback until the browser returns. */
async function spawnClaudeLogin(
  cli: BotToolsCli,
  folder: string,
  args: readonly string[],
  env: Record<string, string>,
  cols: number
) {
  const { spawnUnifiedPty } = await import('../../pty/rust-pty-host/pty-backend')
  const child = await spawnUnifiedPty(cli.command, [...cli.prefixArgs, 'mcp', 'login', ...args], {
    cwd: folder,
    env: { ...cli.env, ...env },
    cols,
    rows: 30
  })
  const said = { output: '' }
  child.onData((data) => {
    said.output = sliceTailAtCodeUnitLimit(`${said.output}${data}`, 32_000)
  })
  const exited = new Promise<number>((resolve) => child.onExit(({ exitCode }) => resolve(exitCode)))
  const timer = setTimeout(() => child.kill(), SIGN_IN_TIMEOUT_MS)
  void exited.finally(() => clearTimeout(timer))
  // `claude mcp login` exits 0 once the browser has signed it in.
  return { child, said, exited, finished: exited.then((code) => code === 0) }
}

/** The page and the outcome; null when this Claude is too old to print the page. */
async function runClaudeLogin(
  cli: BotToolsCli,
  folder: string,
  servers: readonly BotToolServer[],
  name: string,
  link: 'helper' | 'printed'
): Promise<{ authorizationUrl: string; finished: Promise<boolean> } | null> {
  const dir = await mkdtemp(join(tmpdir(), 'topo-bot-tool-sign-in-'))
  const helper = join(dir, 'browser')
  if (link === 'helper') {
    await writeFile(helper, LINK_HELPER, { mode: 0o700 })
  }
  // Wide enough that a printed page never wraps.
  const { child, said, exited, finished } =
    link === 'printed'
      ? await spawnClaudeLogin(cli, folder, ['--no-browser', name], {}, 4096)
      : await spawnClaudeLogin(cli, folder, [name], { BROWSER: helper }, 120)
  void exited.finally(() => rm(dir, { recursive: true, force: true }))
  const deadline = Date.now() + LINK_WAIT_MS
  while (Date.now() < deadline) {
    const page =
      link === 'printed'
        ? printedSignInPage(said.output)
        : await readFile(`${helper}.link`, 'utf8').catch(() => null)
    if (page) {
      return { authorizationUrl: page.trim(), finished }
    }
    const code = await Promise.race([exited, delay(250).then(() => null)])
    if (code !== null) {
      if (link === 'printed' && /unknown option .?--no-browser/.test(said.output)) {
        return null
      }
      const reason = lastLine(redactBotToolText(said.output, servers))
      throw reason === null
        ? new BotFailureError('toolClaudeSignInFailed', { name })
        : new Error(reason)
    }
  }
  child.kill()
  throw new BotFailureError('toolClaudeNoSignInPage', { name })
}

// eslint-disable-next-line no-control-regex -- the terminal ends the address with an escape sequence.
const PRINTED_PAGE = /https?:\/\/[^\s\u0007\u001b]+(?=[\s\u0007\u001b])/

/** The page `claude mcp login --no-browser` printed, once all of it has arrived. */
export function printedSignInPage(output: string): string | null {
  return PRINTED_PAGE.exec(output)?.[0] ?? null
}

// eslint-disable-next-line no-control-regex -- terminal output carries escape sequences.
const ESCAPES = /\u001b\[[0-9;?]*[A-Za-z]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g

function lastLine(output: string): string | null {
  const lines = output
    .replace(ESCAPES, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  return lines.at(-1) ?? null
}
