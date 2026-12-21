import type { Socket } from 'node:net'

type AskpassRequest = { token: unknown; prompt: string; promptType: string }

/** Null for anything that is not a JSON object. */
export function parseAskpassRequest(rawLine: string): AskpassRequest | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawLine)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null
  }
  const { token, prompt, promptType }: Record<string, unknown> = { ...parsed }
  return {
    token,
    prompt: typeof prompt === 'string' ? prompt : '',
    promptType: typeof promptType === 'string' ? promptType : ''
  }
}

export function writeJsonReply(
  socket: Socket,
  payload: { ok: true; value: string } | { ok: false }
): void {
  if (socket.destroyed) {
    return
  }
  socket.end(`${JSON.stringify(payload)}\n`)
}
