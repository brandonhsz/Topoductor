export type TopoAwayApi = {
  /** When Topo's backend was lost, in milliseconds since the epoch; null while it is here. */
  readSince: () => Promise<number | null>
  onSinceChanged: (callback: (since: number | null) => void) => () => void
  retry: () => Promise<void>
}
