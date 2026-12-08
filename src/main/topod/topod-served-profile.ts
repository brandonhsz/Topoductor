// The Topo profile this topod opened at startup, which it serves for the process's life.

let served: string | null = null

export function recordTopodServedProfile(profileId: string): void {
  served = profileId
}

/** Null before a profile opens: nothing is served yet. */
export function topodServedProfileId(): string | null {
  return served
}
