/** A whole number of milliseconds from an env var, capped at `max`; `fallback` when unset or invalid. */
export function envMs(value: string | undefined, fallback: number, max: number): number {
  const parsed = value === undefined || value.trim() === '' ? Number.NaN : Number(value)
  return Number.isInteger(parsed) && parsed >= 0 ? Math.min(parsed, max) : fallback
}
