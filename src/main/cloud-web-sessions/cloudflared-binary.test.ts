import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../ipc/command-path/command-path-resolver', () => ({
  resolveCommandOnLocalPath: async () => null
}))
vi.mock('../runtime/agent-session/environment/structured-agent-shell-environment', () => ({
  hostShellEnvironment: async () => ({})
}))

const {
  CLOUDFLARED_PINNED_VERSION,
  extractSingleFileFromTgz,
  pinnedCloudflaredAsset,
  resolveCloudflaredBinary
} = await import('./cloudflared-binary')
const { listenerOriginOf } = await import('./cloud-web-session-install')

function tarWith(name: string, body: Buffer): Buffer {
  const header = Buffer.alloc(512)
  header.write(name, 0)
  header.write(body.length.toString(8).padStart(11, '0'), 124)
  header.write('0', 156)
  const padded = Buffer.alloc(Math.ceil(body.length / 512) * 512)
  body.copy(padded)
  return Buffer.concat([header, padded, Buffer.alloc(1024)])
}

const folders: string[] = []
afterEach(() => {
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true })
  }
})

function folder(): string {
  const path = mkdtempSync(join(tmpdir(), 'topo-cloudflared-'))
  folders.push(path)
  return path
}

describe('cloudflared binary', () => {
  it('pins an asset for every desktop platform Topo ships', () => {
    for (const [platform, arch] of [
      ['darwin', 'arm64'],
      ['darwin', 'x64'],
      ['linux', 'x64'],
      ['linux', 'arm64'],
      ['win32', 'x64']
    ] as const) {
      expect(pinnedCloudflaredAsset(platform, arch)?.sha256).toMatch(/^[0-9a-f]{64}$/)
    }
    expect(pinnedCloudflaredAsset('linux', 'ia32')).toBeNull()
  })

  it('extracts the binary from a macOS release archive', async () => {
    const archive = gzipSync(tarWith('cloudflared', Buffer.from('binary-bytes')))
    expect((await extractSingleFileFromTgz(archive, 'cloudflared')).toString()).toBe('binary-bytes')
  })

  it('prefers the host’s own cloudflared', async () => {
    const fetchImpl = vi.fn()
    await expect(
      resolveCloudflaredBinary({
        userDataPath: folder(),
        findOnPath: async () => '/opt/homebrew/bin/cloudflared',
        fetchImpl
      })
    ).resolves.toBe('/opt/homebrew/bin/cloudflared')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('refuses a download whose hash is not the pinned one', async () => {
    const userDataPath = folder()
    const fetchImpl = vi.fn(async (_url: string | URL | Request) => new Response('tampered'))
    await expect(
      resolveCloudflaredBinary({ platform: 'linux', arch: 'x64', userDataPath, fetchImpl })
    ).rejects.toThrow('cloudflared_checksum_mismatch')
    expect(String(fetchImpl.mock.calls[0]?.[0])).toBe(
      `https://github.com/cloudflare/cloudflared/releases/download/${CLOUDFLARED_PINNED_VERSION}/cloudflared-linux-amd64`
    )
    expect(() =>
      readFileSync(join(userDataPath, 'cloudflared', CLOUDFLARED_PINNED_VERSION, 'cloudflared'))
    ).toThrow()
  })

  it('refuses platforms with no pinned release', async () => {
    await expect(
      resolveCloudflaredBinary({ platform: 'freebsd', arch: 'x64', userDataPath: folder() })
    ).rejects.toThrow('cloudflared_unsupported_platform')
  })
})

describe('listenerOriginOf', () => {
  it('forwards to loopback for a wildcard bind and keeps a pinned address', () => {
    expect(listenerOriginOf('ws://0.0.0.0:6768')).toBe('http://127.0.0.1:6768')
    expect(listenerOriginOf('ws://127.0.0.1:6769')).toBe('http://127.0.0.1:6769')
    expect(listenerOriginOf('ws://[::]:6768')).toBe('http://127.0.0.1:6768')
    expect(listenerOriginOf('ws://100.64.0.3:6768')).toBe('http://100.64.0.3:6768')
    expect(listenerOriginOf(null)).toBeNull()
  })
})
