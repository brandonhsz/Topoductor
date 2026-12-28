import { join } from 'node:path'
import { app, BaseWindow, WebContentsView, type WebContents } from 'electron'
import { resolveMainBundleDir } from '../worker-threads/worker-thread-entry-path'
import { desktopRendererHtmlPath } from './desktop-bundle-paths'
import { installPrivilegedWindowNavigationPolicy } from './security/privileged-window-navigation'

/**
 * A transparent always-on-top window that never takes the keyboard. A BaseWindow, not a BrowserWindow: main
 * treats every BrowserWindow as an app window when it broadcasts, counts open windows or picks one to focus.
 */
export function createFloatingPanelWindow(options: {
  title: string
  preload: string
  partition: string
}): { window: BaseWindow; view: WebContentsView } {
  const mac = process.platform === 'darwin'
  const window = new BaseWindow({
    title: options.title,
    width: 1,
    height: 1,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    // Clicking it never takes the keyboard. On X11 this also exempts it from the window manager.
    focusable: false,
    acceptFirstMouse: true,
    alwaysOnTop: true,
    // A non-activating panel is the only macOS window that may float over fullscreen apps.
    ...(mac ? { type: 'panel', hiddenInMissionControl: true } : {})
  })
  window.setAlwaysOnTop(true, 'floating')
  if (mac) {
    // Why skipTransformProcessType: the default turns Topo into a Dock-less accessory app.
    window.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true
    })
  } else if (process.platform === 'linux') {
    window.setVisibleOnAllWorkspaces(true)
  }
  const view = new WebContentsView({
    webPreferences: {
      preload: join(resolveMainBundleDir(__dirname), options.preload),
      partition: options.partition,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  view.setBackgroundColor('#00000000')
  window.contentView.addChildView(view)
  const contents = view.webContents
  installPrivilegedWindowNavigationPolicy(contents)
  contents.session.setPermissionRequestHandler((_contents, _permission, callback) =>
    callback(false)
  )
  contents.session.setPermissionCheckHandler(() => false)
  return { window, view }
}

export function loadFloatingPanelPage(contents: WebContents, page: string): Promise<void> {
  return !app.isPackaged && process.env.ELECTRON_RENDERER_URL
    ? contents.loadURL(`${process.env.ELECTRON_RENDERER_URL}/${page}`)
    : contents.loadFile(desktopRendererHtmlPath(page))
}
