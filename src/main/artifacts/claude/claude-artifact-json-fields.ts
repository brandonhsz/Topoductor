/** The own fields of a JSON object, or null for arrays, primitives and null. */
export function jsonFields(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null
}
