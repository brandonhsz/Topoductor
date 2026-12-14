// Host-advertised: topoAccount.* lets a client sign this host's Topo account in and out.
export const TOPO_ACCOUNT_SERVER_SIGN_IN_RUNTIME_CAPABILITY =
  'topo-account.server-sign-in.v1' as const

// Host-advertised: `topoAccount.signIn.start` takes `approveInBrowser`, so nothing is pasted back.
export const TOPO_ACCOUNT_APPROVE_IN_BROWSER_RUNTIME_CAPABILITY =
  'topo-account.server-sign-in.approve-in-browser.v1' as const
