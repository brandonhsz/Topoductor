export async function listAll(bucket: R2Bucket, prefix: string): Promise<{ key: string; size: number }[]> {
  const objects: { key: string; size: number }[] = []
  let cursor: string | undefined
  do {
    const page = await bucket.list({ prefix, ...(cursor ? { cursor } : {}) })
    for (const object of page.objects) { objects.push({ key: object.key, size: object.size }) }
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
  return objects
}

// R2 deletes at most 1000 keys per call.
export async function deletePrefix(bucket: R2Bucket, prefix: string): Promise<void> {
  const keys = (await listAll(bucket, prefix)).map((object) => object.key)
  for (let start = 0; start < keys.length; start += 1000) {
    await bucket.delete(keys.slice(start, start + 1000))
  }
}

// Reads at most `limit` bytes; null when the body is longer.
export async function readLimited(body: ReadableStream<Uint8Array> | null, limit: number): Promise<Uint8Array | null> {
  if (!body) { return new Uint8Array() }
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) { break }
    total += value.byteLength
    if (total > limit) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}
