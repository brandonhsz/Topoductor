import { hostname } from 'node:os'
import type { TopoSignInServer } from '../../../shared/bots/hosts/host-topo-sign-in'

/** This host's name for its signed-out copy when it is a headless Topo server (`topo serve`, topod),
 *  as `topo auth login` names it; null on a computer with Topo's window. */
export function topoSignInServer(runtime: { servesWithoutWindow(): boolean }): TopoSignInServer {
  return runtime.servesWithoutWindow() ? hostname().slice(0, 256) : null
}
