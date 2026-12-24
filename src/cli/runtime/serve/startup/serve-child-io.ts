import type { ProcessSpec } from '@topo/process-host/process-spec'
import { SERVE_UPDATE_HANDOFF_PATH_ENV } from '../../../../shared/remote-runtime/serve-supervisor/serve-update-handoff'
import { withServeAppImageRelaunch } from '../updates/serve-appimage-update'
import { windowsStopChannelEnv } from '../supervision/serve-windows-supervision'

type ServeChildIoArgs = {
  env: NodeJS.ProcessEnv
  appImageRelaunchTarget: string | null
  handoffPath: string | null
  recipeJson: boolean
  supervise: boolean | undefined
}

/** Env and stdio for a serve child; update handoffs and the Windows stop channel both need IPC. */
export function serveChildIo(args: ServeChildIoArgs): Pick<ProcessSpec, 'env' | 'stdio'> {
  const stopChannelEnv = windowsStopChannelEnv(args.supervise)
  const env = {
    ...withServeAppImageRelaunch(args.env, args.appImageRelaunchTarget),
    ...stopChannelEnv
  }
  if (args.handoffPath) {
    env[SERVE_UPDATE_HANDOFF_PATH_ENV] = args.handoffPath
  }
  const stdio: ProcessSpec['stdio'] = args.recipeJson
    ? ['ignore', 'pipe', 'inherit']
    : args.handoffPath || stopChannelEnv
      ? ['inherit', 'inherit', 'inherit', 'ipc']
      : 'inherit'
  return { env, stdio }
}
