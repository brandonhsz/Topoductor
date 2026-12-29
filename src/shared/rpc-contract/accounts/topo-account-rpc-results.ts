import type {
  TopoAccountServerStatus,
  TopoAccountSignInStatus
} from '../../topo-account-server-sign-in'

export type TopoAccountRpcResults = {
  'topoAccount.selectOrg': TopoAccountServerStatus
  'topoAccount.signIn.cancel': TopoAccountSignInStatus
  'topoAccount.signIn.start': TopoAccountSignInStatus
  'topoAccount.signIn.wait': TopoAccountSignInStatus
  'topoAccount.signOut': TopoAccountServerStatus
  'topoAccount.status': TopoAccountServerStatus
}
