import type { RowThread, ThreadAddress } from './row-thread'

/** A thread as its sheets name it, from a row or an open tab. */
export type ThreadSubject = Readonly<{
  address: ThreadAddress
  thread: RowThread
  /** What keeps it from being marked done is the user's answer. */
  waiting: boolean
  title: string
  workspaceName: string
}>
