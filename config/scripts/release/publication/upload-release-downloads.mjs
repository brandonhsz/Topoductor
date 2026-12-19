#!/usr/bin/env node
// Uploads release files to the downloads Worker (cloud/apps/release-downloads), then publishes,
// which keeps only the newest releases in R2.
// Usage: upload-release-downloads.mjs [--no-publish] --version 1.4.335 <file>...
// --no-publish uploads without rebuilding the catalog, so the files stay off the download page.
// Env: TOPO_DOWNLOADS_UPLOAD_TOKEN (required), TOPO_DOWNLOADS_URL (Worker origin).
import { open, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const DEFAULT_ORIGIN = 'https://topo-release-downloads.topoductor.workers.dev'
// Workers cap request bodies near 100 MB; R2 needs equal-sized parts of at least 5 MiB.
export const PART_SIZE = 64 * 1024 * 1024
const ATTEMPTS = 4

export function partRanges(size, partSize = PART_SIZE) {
  const ranges = []
  for (let offset = 0, partNumber = 1; offset < size; offset += partSize, partNumber += 1) {
    ranges.push({ partNumber, offset, length: Math.min(partSize, size - offset) })
  }
  return ranges
}

async function withRetry(label, task) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await task()
    } catch (error) {
      if (attempt >= ATTEMPTS) {
        throw new Error(`${label} failed after ${ATTEMPTS} attempts: ${error.message}`)
      }
      console.warn(`${label}: ${error.message}; retrying`)
      await new Promise((done) => setTimeout(done, attempt * 3000))
    }
  }
}

function client(origin, token) {
  return async (method, path, body) => {
    const response = await fetch(`${origin}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}` },
      body
    })
    if (!response.ok) {
      throw new Error(`${method} ${path} -> ${response.status} ${await response.text()}`)
    }
    return response.status === 204 ? null : response.json()
  }
}

async function readPart(handle, { offset, length }) {
  const buffer = Buffer.alloc(length)
  const { bytesRead } = await handle.read(buffer, 0, length, offset)
  if (bytesRead !== length) {
    throw new Error(`short read at ${offset}`)
  }
  return buffer
}

async function uploadFile(request, version, file) {
  const name = basename(file)
  const { size } = await stat(file)
  if (size === 0) {
    throw new Error(`${file} is empty`)
  }
  const path = `/downloads/_upload/v${version}/${encodeURIComponent(name)}`
  const { uploadId } = await withRetry(`${name} start`, () => request('POST', path))
  const handle = await open(file, 'r')
  try {
    const parts = []
    for (const range of partRanges(size)) {
      const body = await readPart(handle, range)
      const query = `?uploadId=${encodeURIComponent(uploadId)}&partNumber=${range.partNumber}`
      parts.push(
        await withRetry(`${name} part ${range.partNumber}`, () =>
          request('PUT', path + query, body)
        )
      )
    }
    await withRetry(`${name} complete`, () =>
      request('POST', `${path}?uploadId=${encodeURIComponent(uploadId)}`, JSON.stringify({ parts }))
    )
    console.log(`uploaded ${name} (${(size / 1048576).toFixed(1)} MB)`)
  } catch (error) {
    await request('DELETE', `${path}?uploadId=${encodeURIComponent(uploadId)}`).catch(() => {})
    throw error
  } finally {
    await handle.close()
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    options: { version: { type: 'string' }, 'no-publish': { type: 'boolean' } },
    allowPositionals: true
  })
  const version = values.version?.replace(/^v/, '')
  if (!version || !/^\d+\.\d+\.\d+$/.test(version) || positionals.length === 0) {
    throw new Error('usage: upload-release-downloads.mjs [--no-publish] --version X.Y.Z <file>...')
  }
  const token = process.env.TOPO_DOWNLOADS_UPLOAD_TOKEN
  if (!token) {
    throw new Error('TOPO_DOWNLOADS_UPLOAD_TOKEN is not set')
  }
  const origin = (process.env.TOPO_DOWNLOADS_URL || DEFAULT_ORIGIN).replace(/\/$/, '')
  const request = client(origin, token)
  for (const file of positionals) {
    await uploadFile(request, version, file)
  }
  if (values['no-publish']) {
    return
  }
  const published = await withRetry('publish', () => request('POST', '/downloads/_publish'))
  console.log(`downloads now list ${published.releases.join(', ')}`)
  if (published.removed.length > 0) {
    console.log(`removed ${published.removed.join(', ')}`)
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => {
    console.error(error.message)
    process.exit(1)
  })
}
