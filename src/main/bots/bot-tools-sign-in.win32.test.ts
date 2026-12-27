import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { RpcCallerIdentity } from '../runtime/rpc/callers/rpc-caller-identity'
import { writeBotToolServers } from './tools/bot-tools-file'
import type { BotToolsCli } from './tools/bot-tools-home'
import {
  botToolSignInStatus,
  connectBotTool,
  finishBotToolSignIn,
  printedSignInPage
} from './tools/bot-tools-sign-in'

// Waits on its own callback like `claude mcp login`; `old` predates --no-browser.
const FAKE_CLAUDE = `
const args = process.argv.slice(2)
const old = args.shift() === 'old'
if (args[0] !== 'mcp' || args[1] !== 'login') process.exit(0)
if (old && args.includes('--no-browser')) {
  console.error("error: unknown option '--no-browser'")
  process.exit(1)
}
if (old) process.exit(0)
const server = require('node:http').createServer((request, response) => {
  response.end('ok', () => process.exit(request.url.includes('code=') ? 0 : 1))
})
server.listen(0, '127.0.0.1', () => {
  const callback = encodeURIComponent('http://127.0.0.1:' + server.address().port + '/callback')
  const page = 'https://auth.example/authorize?scope=' + 's'.repeat(400) + '&redirect_uri=' + callback
  console.log('Visit this URL to authorize:\\n  ' + page + '\\n\\nWaiting for authorization...')
})
`
const PHONE: RpcCallerIdentity = { kind: 'paired-device', deviceId: 'phone' }

describe('printedSignInPage', () => {
  it('waits for the whole address and takes it from a terminal link', () => {
    const page = 'https://auth.example/authorize?state=abc'
    expect(printedSignInPage(`Visit:\r\n  ${page}`)).toBeNull()
    expect(printedSignInPage(`Visit:\r\n  ${page}\r\n`)).toBe(page)
    expect(printedSignInPage(`\u001b]8;id=1;${page}\u001b\\${page.slice(0, 20)}`)).toBe(page)
  })
})

describe.skipIf(process.platform !== 'win32')(
  'Claude tool sign-in on Windows',
  { timeout: 60_000 },
  () => {
    let root: string

    beforeEach(async () => {
      root = mkdtempSync(join(tmpdir(), 'bot-tool-sign-in-'))
      mkdirSync(join(root, 'bot'))
      writeFileSync(join(root, 'claude.cjs'), FAKE_CLAUDE)
      await writeBotToolServers(join(root, 'bot'), [
        { name: 'app', url: 'https://app.example/mcp' }
      ])
    })

    afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))

    const claude = (version: 'current' | 'old'): BotToolsCli => ({
      botId: `bot-${version}`,
      folder: join(root, 'bot'),
      signInFolder: join(root, 'sign-in'),
      otherBotFolders: [],
      agent: 'claude',
      command: process.execPath,
      prefixArgs: [join(root, 'claude.cjs'), version],
      env: Object.fromEntries(
        Object.entries(process.env).filter(
          (entry): entry is [string, string] => entry[1] !== undefined
        )
      ),
      accountHome: join(root, 'account')
    })

    it('hands another device the page and finishes with the address it landed on', async () => {
      const cli = claude('current')
      const { authorizationUrl } = await connectBotTool(cli.botId, 'app', async () => cli, PHONE)
      const callback = new URL(authorizationUrl ?? '').searchParams.get('redirect_uri')
      expect(callback).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/)

      await finishBotToolSignIn(cli, 'app', `${callback}?code=abc`)
      await expect
        .poll(() => botToolSignInStatus(cli.botId, 'app'), { timeout: 15_000 })
        .toBe('done')
    })

    it('lets a Claude without --no-browser open the browser, but only for this computer', async () => {
      const cli = claude('old')
      await expect(connectBotTool(cli.botId, 'app', async () => cli, PHONE)).rejects.toThrow(
        'signs in on the computer the agent runs on'
      )
      await expect(connectBotTool(cli.botId, 'app', async () => cli)).resolves.toEqual({
        authorizationUrl: null
      })
      await expect
        .poll(() => botToolSignInStatus(cli.botId, 'app'), { timeout: 15_000 })
        .toBe('done')
    })
  }
)
