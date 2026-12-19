import { requireDesktopCaller } from './access-token-auth'
import { bindSessionMachine } from './desktop-sessions'
import { HttpError } from '../http/json-endpoint'

/** The desktop caller, with its session bound to the machine it says it is. */
export async function requireMachineBoundCaller(request: Request, machineId: string) {
  const caller = await requireDesktopCaller(request)
  if (caller.session.machineId && caller.session.machineId !== machineId) {
    throw new HttpError(403, 'machine_mismatch')
  }
  if (!caller.session.machineId) {
    await bindSessionMachine(caller.session.id, machineId)
  }
  return caller
}
