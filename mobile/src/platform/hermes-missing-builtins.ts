// Hermes lacks Array.prototype.toSorted (it has toReversed/toSpliced/with), which mobile and src/shared call.
// The WebView polyfills install only what is missing, so engines that have a built-in keep it.
import { installOlderWebViewPolyfills } from '../mobile-web-shell/bridge/page-lifecycle/older-webview-polyfills'
import { installAbortSignalPolyfills } from './abort-signal-builtins'

installOlderWebViewPolyfills()
installAbortSignalPolyfills()
