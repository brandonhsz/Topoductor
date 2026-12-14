import { describe, expect, it } from 'vitest'
import { getDatabase } from '../src/database/topo-cloud-database'
import { CLOUD_ORIGIN, cloudFetch, freshCloudDatabasePerTest } from './cloud-test-server'

freshCloudDatabasePerTest()

const fields = {
  feedback: 'The terminal froze',
  submissionType: 'feedback',
  githubLogin: 'octo',
  githubEmail: null,
  appVersion: '1.4.318',
  platform: 'darwin',
  osRelease: '24.6.0',
  arch: 'arm64'
}

async function stored() {
  const db = await getDatabase()
  return (await db.execute('SELECT * FROM feedback_submissions')).rows
}

describe('POST /v1/feedback', () => {
  it('keeps a JSON submission, as the phone and the desktop without attachments send it', async () => {
    const response = await cloudFetch(`${CLOUD_ORIGIN}/v1/feedback`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(fields)
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, imagesDelivered: false })
    const rows = await stored()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ feedback: 'The terminal froze', github_login: 'octo', github_email: null })
  })

  it('keeps the diagnostic bundle and images of a multipart submission', async () => {
    const form = new FormData()
    for (const [key, value] of Object.entries(fields)) {
      if (value !== null) {
        form.append(key, value)
      }
    }
    form.append('diagnosticBundleFile', new Blob(['{"span":1}\n'], { type: 'application/x-ndjson' }), 'b.ndjson')
    form.append('feedbackImage', new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }), 'a.png')
    const response = await cloudFetch(`${CLOUD_ORIGIN}/v1/feedback`, { method: 'POST', body: form })
    expect(await response.json()).toEqual({ ok: true, imagesDelivered: true })
    const [row] = await stored()
    expect(row?.diagnostic_bundle).toBe('{"span":1}\n')
    expect(JSON.parse(String(row?.images_json))).toEqual([{ contentType: 'image/png', base64: 'AQID' }])
  })

  it('refuses a submission without text', async () => {
    const response = await cloudFetch(`${CLOUD_ORIGIN}/v1/feedback`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...fields, feedback: '' })
    })
    expect(response.status).toBe(400)
    expect(await stored()).toHaveLength(0)
  })
})
