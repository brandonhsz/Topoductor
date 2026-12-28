import { join } from 'node:path'
import { TOPOD_LOCK_FILE_NAME } from '../../../main/topod/instance-lock/topod-instance-lock'
import { readTopodInstanceLockRecord } from '../../../main/topod/instance-lock/topod-instance-lock-record'
import { compareTopodProcessIdentity } from '../../../main/topod/instance-lock/topod-process-start-time'

/** Only a proven holder counts: a crash leaves a record whose PID another program may reuse. */
export function readProvenProfileLockHolder(userDataPath: string): number | null {
  const record = readTopodInstanceLockRecord(join(userDataPath, TOPOD_LOCK_FILE_NAME))
  return record && compareTopodProcessIdentity(record.pid, record) === 'matches' ? record.pid : null
}
