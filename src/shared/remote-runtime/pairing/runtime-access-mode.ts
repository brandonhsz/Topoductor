/** How much of a host a paired Topo may touch; a future read-only mode joins this list. */
export const RUNTIME_ACCESS_MODES = ['full', 'limited'] as const
export type RuntimeAccessMode = (typeof RUNTIME_ACCESS_MODES)[number]

// Absent or unknown stays full so grants minted before access modes keep working.
export function parseRuntimeAccessMode(value: unknown): RuntimeAccessMode {
  return value === 'limited' ? 'limited' : 'full'
}

export function isRuntimeAccessMode(value: unknown): value is RuntimeAccessMode {
  return typeof value === 'string' && (RUNTIME_ACCESS_MODES as readonly string[]).includes(value)
}
