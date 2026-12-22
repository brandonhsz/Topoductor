import type { BotMirrorView } from '../../shared/bot-mirror/bot-mirror-contract'
import type { BotTurnAnswer } from '../../shared/bot-mirror/bot-turns-cloud-contract'
import type { BotTurnHold } from '../bots/bot-turn-gate'
import type { BotMirrorRecord } from './bot-mirror-records'

/** How the owner sees one shared bot from this host: who holds it and which backups can take over. */
export function botMirrorView(args: {
  record: BotMirrorRecord
  answer: BotTurnAnswer | null
  hold: BotTurnHold | null
  devices: readonly { machineId: string; label: string; online: boolean }[]
  self: string | null
  copiedAt: number | null
  cloudOff: boolean
}): BotMirrorView {
  const { record, answer, self } = args
  const devices = new Map(args.devices.map((device) => [device.machineId, device]))
  const holder = answer?.holderMachineId ?? record.holderMachineId
  const revision = answer?.revision ?? record.revision
  return {
    botId: record.botId,
    mirrorId: record.mirrorId,
    takeoverAfterMs: record.takeoverAfterMs,
    holderMachineId: holder,
    here: args.hold ?? 'working',
    revision,
    copiedAt: args.copiedAt,
    cloudOff: args.cloudOff,
    hosts: record.hosts.map((host) => {
      const seen = answer?.hosts.find((entry) => entry.machineId === host.machineId)
      const synced = host.machineId === holder ? revision : (seen?.syncedRevision ?? null)
      const online = host.machineId === self ? true : (devices.get(host.machineId)?.online ?? null)
      return {
        ...host,
        label: devices.get(host.machineId)?.label ?? host.label,
        self: host.machineId === self,
        holder: host.machineId === holder,
        online,
        syncedRevision: synced,
        ready: online === true && (synced ?? 0) > 0
      }
    })
  }
}
