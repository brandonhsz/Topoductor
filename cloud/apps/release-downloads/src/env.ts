export type Env = {
  DOWNLOADS: R2Bucket
  // Bearer token the release jobs send; absent means uploads are refused.
  UPLOAD_TOKEN?: string
  KEEP_RELEASES?: string
}

const DEFAULT_KEEP = 3

export function keptReleaseCount(env: Env): number {
  const parsed = Number(env.KEEP_RELEASES ?? DEFAULT_KEEP)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : DEFAULT_KEEP
}
