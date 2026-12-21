import { noopUnsubscribe } from '../web-storage'

/** The web client has no embedded browser, so no main process ever asks it to drive a browser tab. */
export const WEB_BROWSER_TAB_REQUEST_API = {
  onRequestTabCreate: () => noopUnsubscribe,
  replyTabCreate: () => {},
  browserTabRequestsReady: () => {},
  onRequestRemoteCliBrowserScope: () => noopUnsubscribe,
  replyRemoteCliBrowserScope: () => {},
  onRequestTabSetProfile: () => noopUnsubscribe,
  replyTabSetProfile: () => {},
  onRequestTabClose: () => noopUnsubscribe,
  replyTabClose: () => {},
  onBrowserPageTabShortcut: () => noopUnsubscribe,
  onToggleProjectsCollapse: () => noopUnsubscribe,
  onFocusBrowserAddressBar: () => noopUnsubscribe,
  onShowBrowserHistory: () => noopUnsubscribe,
  onFindInBrowserPage: () => noopUnsubscribe,
  onReloadBrowserPage: () => noopUnsubscribe,
  onBrowserHistoryNavigate: () => noopUnsubscribe,
  onBrowserPagePointerDown: () => noopUnsubscribe,
  onZoomBrowserPage: () => noopUnsubscribe,
  onHardReloadBrowserPage: () => noopUnsubscribe
}
