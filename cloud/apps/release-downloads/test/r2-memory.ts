// In-memory stand-in for the R2Bucket subset the downloads Worker uses, multipart and ranges included.
type Stored = { bytes: Uint8Array; contentType?: string; uploaded: Date }

export type MemoryBucket = R2Bucket & { keys: () => string[] }

async function toBytes(value: unknown): Promise<Uint8Array> {
  if (typeof value === 'string') { return new TextEncoder().encode(value) }
  if (value instanceof ReadableStream) { return new Uint8Array(await new Response(value).arrayBuffer()) }
  if (ArrayBuffer.isView(value)) { return new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength)) }
  throw new Error('r2_memory_unsupported_value')
}

function parseRange(range: unknown, size: number): R2Range | undefined {
  const header = range instanceof Headers ? range.get('range') : null
  const match = header && /^bytes=(\d*)-(\d*)$/.exec(header)
  if (!match) { return undefined }
  if (match[1] === '') { return { suffix: Number(match[2]) } }
  const offset = Number(match[1])
  const end = match[2] === '' ? size - 1 : Number(match[2])
  return { offset, length: end - offset + 1 }
}

function objectFor(key: string, stored: Stored, range?: R2Range) {
  let bytes = stored.bytes
  if (range) {
    const start = 'suffix' in range ? stored.bytes.length - range.suffix : (range.offset ?? 0)
    const length = 'suffix' in range ? range.suffix : (range.length ?? stored.bytes.length - start)
    bytes = stored.bytes.slice(start, start + length)
  }
  return {
    key,
    size: stored.bytes.byteLength,
    uploaded: stored.uploaded,
    httpEtag: `"${key}"`,
    range,
    writeHttpMetadata: (headers: Headers) => {
      if (stored.contentType) { headers.set('content-type', stored.contentType) }
    },
    get body() {
      return new Blob([bytes]).stream()
    },
    json: async () => JSON.parse(new TextDecoder().decode(bytes))
  }
}

export function memoryBucket(pageSize = 2): MemoryBucket {
  const store = new Map<string, Stored>()
  const pending = new Map<string, { key: string; contentType?: string; parts: Map<number, Uint8Array> }>()
  let clock = Date.UTC(2026, 11, 1)
  let uploads = 0
  const save = (key: string, bytes: Uint8Array, contentType?: string) => {
    clock += 1000
    store.set(key, { bytes, contentType, uploaded: new Date(clock) })
  }
  const resume = (key: string, uploadId: string) => ({
    key,
    uploadId,
    async uploadPart(partNumber: number, value: unknown) {
      const upload = pending.get(uploadId)
      if (!upload || upload.key !== key) { throw new Error('no_such_upload') }
      upload.parts.set(partNumber, await toBytes(value))
      return { partNumber, etag: `etag-${partNumber}` }
    },
    async complete(parts: R2UploadedPart[]) {
      const upload = pending.get(uploadId)
      if (!upload) { throw new Error('no_such_upload') }
      const chunks = parts.map((part) => upload.parts.get(part.partNumber)!)
      const bytes = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0))
      let offset = 0
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
      pending.delete(uploadId)
      save(key, bytes, upload.contentType)
      return objectFor(key, store.get(key)!)
    },
    async abort() {
      pending.delete(uploadId)
    }
  })
  const bucket = {
    keys: () => [...store.keys()].sort(),
    async put(key: string, value: unknown, options?: R2PutOptions) {
      const contentType = (options?.httpMetadata as R2HTTPMetadata | undefined)?.contentType
      save(key, await toBytes(value), contentType)
      return objectFor(key, store.get(key)!)
    },
    async get(key: string, options?: R2GetOptions) {
      const stored = store.get(key)
      return stored ? objectFor(key, stored, parseRange(options?.range, stored.bytes.length)) : null
    },
    async head(key: string) {
      const stored = store.get(key)
      return stored ? objectFor(key, stored) : null
    },
    async list(options?: R2ListOptions) {
      const prefix = options?.prefix ?? ''
      const start = Number(options?.cursor ?? 0)
      const entries: Array<{ prefix: string } | { key: string }> = []
      const seen = new Set<string>()
      for (const key of [...store.keys()].filter((candidate) => candidate.startsWith(prefix)).sort()) {
        const rest = key.slice(prefix.length)
        const cut = options?.delimiter ? rest.indexOf(options.delimiter) : -1
        if (cut === -1) { entries.push({ key }); continue }
        const delimited = prefix + rest.slice(0, cut + 1)
        if (!seen.has(delimited)) { seen.add(delimited); entries.push({ prefix: delimited }) }
      }
      const page = entries.slice(start, start + pageSize)
      const truncated = start + pageSize < entries.length
      return {
        objects: page.flatMap((entry) => ('key' in entry ? [objectFor(entry.key, store.get(entry.key)!)] : [])),
        delimitedPrefixes: page.flatMap((entry) => ('prefix' in entry ? [entry.prefix] : [])),
        truncated,
        ...(truncated ? { cursor: String(start + pageSize) } : {})
      }
    },
    async delete(keys: string | string[]) {
      for (const key of Array.isArray(keys) ? keys : [keys]) { store.delete(key) }
    },
    async createMultipartUpload(key: string, options?: R2MultipartOptions) {
      uploads += 1
      const uploadId = `upload-${uploads}`
      const contentType = (options?.httpMetadata as R2HTTPMetadata | undefined)?.contentType
      pending.set(uploadId, { key, contentType, parts: new Map() })
      return resume(key, uploadId)
    },
    resumeMultipartUpload: resume
  }
  return bucket as unknown as MemoryBucket
}
