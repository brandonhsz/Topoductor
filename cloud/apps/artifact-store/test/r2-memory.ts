// In-memory stand-in for the subset of R2Bucket the store uses (put, get, head, list, delete).
type Stored = { bytes: Uint8Array; contentType?: string }

export type MemoryBucket = R2Bucket & { keys: () => string[] }

function objectFor(key: string, stored: Stored) {
  return {
    key,
    size: stored.bytes.byteLength,
    httpMetadata: stored.contentType ? { contentType: stored.contentType } : {},
    get body() {
      return new Blob([stored.bytes]).stream()
    },
    arrayBuffer: async () => stored.bytes.slice().buffer
  }
}

async function toBytes(value: unknown): Promise<Uint8Array> {
  if (value instanceof ArrayBuffer) { return new Uint8Array(value.slice(0)) }
  if (ArrayBuffer.isView(value)) { return new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength)) }
  if (typeof value === 'string') { return new TextEncoder().encode(value) }
  if (value instanceof ReadableStream) { return new Uint8Array(await new Response(value).arrayBuffer()) }
  if (value === null || value === undefined) { return new Uint8Array() }
  throw new Error('r2_memory_unsupported_value')
}

// Small pages by default so callers must follow the cursor.
export function memoryBucket(pageSize = 2): MemoryBucket {
  const store = new Map<string, Stored>()
  const bucket = {
    keys: () => [...store.keys()].sort(),
    async put(key: string, value: unknown, options?: { httpMetadata?: { contentType?: string } }) {
      const stored = { bytes: await toBytes(value), contentType: options?.httpMetadata?.contentType }
      store.set(key, stored)
      return objectFor(key, stored)
    },
    async get(key: string) {
      const stored = store.get(key)
      return stored ? objectFor(key, stored) : null
    },
    async head(key: string) {
      const stored = store.get(key)
      return stored ? objectFor(key, stored) : null
    },
    async list(options?: { prefix?: string; cursor?: string; limit?: number }) {
      const prefix = options?.prefix ?? ''
      const limit = options?.limit ?? pageSize
      const start = Number(options?.cursor ?? 0)
      const matching = [...store.keys()].filter((key) => key.startsWith(prefix)).sort()
      const page = matching.slice(start, start + limit)
      const truncated = start + limit < matching.length
      return {
        objects: page.map((key) => objectFor(key, store.get(key)!)),
        truncated,
        ...(truncated ? { cursor: String(start + limit) } : {}),
        delimitedPrefixes: []
      }
    },
    async delete(keys: string | string[]) {
      for (const key of Array.isArray(keys) ? keys : [keys]) { store.delete(key) }
    }
  }
  return bucket as unknown as MemoryBucket
}
