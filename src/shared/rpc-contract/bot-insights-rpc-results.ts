import type {
  BotMirrorComputer,
  BotMirrorStatus,
  BotMirrorView
} from '../bot-mirror/bot-mirror-contract'
import type { BotMetrics } from '../bots/bot-metrics'
import type { BotUsageView } from '../bots/bot-usage'
import type { BotVersionView } from '../bots/bot-versions'

/** Topo's own bot reads: metrics, spend, versions, automation previews and multihost mirrors. */
export type BotInsightsRpcResults = {
  'bots.metrics.get': { metrics: BotMetrics }
  'bots.usage.get': { usage: BotUsageView }
  'bots.versions.list': { rows: BotVersionView[] }
  'bots.versions.restore': { missing: number }
  'bots.automations.preview': { sessionId: string }
  'botMirror.status': BotMirrorStatus
  'botMirror.share': BotMirrorView | null
  'botMirror.setHosts': BotMirrorView | null
  'botMirror.handOver': { asked: boolean }
  'botMirror.unshare': { unshared: boolean }
  'botMirror.computers': { machineId: string | null; computers: BotMirrorComputer[] }
}
