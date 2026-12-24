import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HostCopyError } from '../../shared/host-copy/host-copy-error'
import { probeTopoServerSignIn } from './topo-cloud-server-sign-in-probe'

const CONFIG = { apiBaseUrl: 'https://login.example.test' }

beforeEach(() => {
  for (const key of [
    'https_proxy',
    'HTTPS_PROXY',
    'http_proxy',
    'HTTP_PROXY',
    'all_proxy',
    'ALL_PROXY'
  ]) {
    vi.stubEnv(key, '')
  }
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('probeTopoServerSignIn', () => {
  it('explains a rejected certificate instead of claiming Topo Cloud is unreachable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw Object.assign(new TypeError('fetch failed'), {
          cause: Object.assign(new Error('self-signed certificate'), {
            code: 'DEPTH_ZERO_SELF_SIGNED_CERT'
          })
        })
      })
    )

    const error = await probeTopoServerSignIn(CONFIG, 'topo-server').catch((e) => e)

    expect(error).toBeInstanceOf(HostCopyError)
    expect(error.data.hostCopy).toEqual({
      code: 'topoAccountCertificateFailed',
      params: { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }
    })
  })

  it('keeps the network guidance for other transport failures', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed')
      })
    )

    await expect(probeTopoServerSignIn(CONFIG, 'topo-server')).rejects.toThrow(
      "Couldn't reach Topo Cloud. Check this server's network and try again."
    )
  })
})
