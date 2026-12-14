import {
  resolveInvokedCliCommand,
  withInvokedCliCommandInNextStep
} from '../orchestration/recovery/runtime-compatibility'
import { SERVE_GAVE_UP_ADVICE } from '../runtime/serve/supervision/serve-supervisor-brake'
import type { ServeServiceStatus } from './serve-service'

export function formatServeServiceInstall(result: Record<string, unknown>): string {
  if (result.dryRun) {
    return `Would write ${String(result.unitPath)}:\n\n${String(result.content)}`
  }
  const lines = [
    `Installed ${String(result.name)} (${String(result.manager)}) at ${String(result.unitPath)}.`
  ]
  if (result.logPath) {
    lines.push(`Log: ${String(result.logPath)}`)
  }
  if (result.linger === 'no') {
    lines.push(
      'Note: lingering is off for this user, so the service stops when you log out. Run `loginctl enable-linger` to keep it running.'
    )
  }
  const cli = resolveInvokedCliCommand()
  lines.push(
<<<<<<< HEAD
    'The service prints no pairing link. While it runs, pair a client with `topo pair`, or a phone with `topo pair --mobile`.'
=======
    `The service prints no pairing link. While it runs, pair a client with \`${cli} pair\`, or a phone with \`${cli} pair --mobile\`.`
>>>>>>> 99854207b1638e62e4d801b626913122df92a1ab
  )
  return lines.join('\n')
}

export function formatServeServiceStatus(status: ServeServiceStatus): string {
  if (!status.installed && status.verdict !== 'live') {
<<<<<<< HEAD
    return `${status.name} is not installed. Run \`topo serve service install\`.`
=======
    return `${status.name} is not installed. Run \`${resolveInvokedCliCommand()} serve service install\`.`
>>>>>>> 99854207b1638e62e4d801b626913122df92a1ab
  }
  const lines = [
    `${status.name} (${status.manager}): ${status.verdict}${status.pid ? `, pid ${status.pid}` : ''} — ${status.detail}`,
    `Unit: ${status.unitPath}${status.installed ? '' : ' (missing)'}`
  ]
  if (status.gaveUp) {
    lines.push(`Gave up: ${status.gaveUp} ${withInvokedCliCommandInNextStep(SERVE_GAVE_UP_ADVICE)}`)
  }
  return lines.join('\n')
}
