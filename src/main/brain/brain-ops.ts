// The brain store's calls the bots DB worker answers (its SQL stays off the runtime's thread), their
// async shape on the main side, and the store's file.
import { dirname, join } from 'node:path'
import type { BrainStore } from './brain-store'

export const BRAIN_OPS = [
  'getPage',
  'pages',
  'read',
  'list',
  'search',
  'index',
  'propose',
  'inbox',
  'decide',
  'verify',
  'forget',
  'restore',
  'searchMisses',
  'syncVector',
  'syncPull',
  'syncPush',
  'librarianLastRun',
  'markLibrarianRun'
] as const satisfies readonly (keyof BrainStore)[]

export type BrainOp = (typeof BRAIN_OPS)[number]

/** The store as the main side reaches it: every call answered by the worker. */
export type BrainRemote = {
  [K in BrainOp]: BrainStore[K] extends (...args: infer A) => infer R
    ? (...args: A) => Promise<R>
    : never
}

export function brainStoreFile(userDataPath: string): string {
  return join(userDataPath, 'brain', 'brain.sqlite')
}

/** The read-only markdown copy sits next to the store file. */
export function brainExportDir(storeFile: string): string {
  return join(dirname(storeFile), 'pages')
}

export function isBrainOp(op: string): op is BrainOp {
  return BRAIN_OPS.some((entry) => entry === op)
}

/** Runs one call the client sent; `BrainRemote` gives each op its own method's arguments. */
export function callBrainOp(store: BrainStore, op: BrainOp, args: readonly unknown[]): unknown {
  const method: (...args: never[]) => unknown = store[op]
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the args crossed the worker boundary from a BrainRemote call of this same op.
  return method.apply(store, args as never[])
}

/** A store opened in this process (tests), behind the same async shape. */
export function inProcessBrain(store: () => BrainStore): BrainRemote {
  const remote = Object.fromEntries(
    BRAIN_OPS.map((op) => [op, async (...args: unknown[]) => callBrainOp(store(), op, args)])
  )
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each op forwards its own arguments to the store method of that name.
  return remote as unknown as BrainRemote
}
