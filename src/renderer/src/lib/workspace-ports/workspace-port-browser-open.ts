import { useTranslate, type Translate } from '@/i18n/use-translate'
import { resolveModifierRouting } from '@/lib/browser/navigation/http-link-modifier-routing'
import { useAppStoreKey } from '@/store/use-app-store-keys'

type PortLinkSettings =
  | { openLinksInApp?: boolean; openLinksInAppModifierInverts?: boolean }
  | null
  | undefined

export function shouldOpenWorkspacePortInTopoBrowser(
  settings: { openLinksInApp?: boolean } | null | undefined
): boolean {
  return settings?.openLinksInApp === true
}

function modifierClickOpensPortInTopo(settings: PortLinkSettings): boolean {
  return resolveModifierRouting(
    true,
    shouldOpenWorkspacePortInTopoBrowser(settings),
    settings?.openLinksInAppModifierInverts === true
  ).wantsTopo
}

function isMacShortcutPlatform(): boolean {
  return typeof navigator !== 'undefined' && navigator.userAgent.includes('Mac')
}

function getPortSystemBrowserHint(t: Translate): string {
  return t(
    'auto.lib.workspacePortBrowserOpen.systemBrowserHint',
    '{{shortcut}}+click to open in the system browser',
    { shortcut: isMacShortcutPlatform() ? '⇧⌘' : '⇧+Ctrl' }
  )
}

/** Omits the system-browser hint when that modifier click opens Topo instead. */
export function usePortOpenBrowserTooltipLabel(openLabel: string): string {
  const t = useTranslate()
  const modifierOpensTopo = useAppStoreKey('settings', modifierClickOpensPortInTopo)
  return modifierOpensTopo
    ? openLabel
    : t('auto.lib.workspacePortBrowserOpen.tooltip', '{{label}}. {{hint}}', {
        label: openLabel,
        hint: getPortSystemBrowserHint(t)
      })
}

type PortOpenClickEvent = Pick<MouseEvent, 'metaKey' | 'ctrlKey' | 'shiftKey'>

export function resolvePortOpenInTopoBrowser({
  settings,
  event,
  isMac
}: {
  settings: PortLinkSettings
  event?: PortOpenClickEvent | null
  isMac: boolean
}): boolean {
  // Keyboard/context-menu opens without pointer events retain saved settings; Shift+Cmd/Ctrl follows the Hold Shift setting.
  if (!event?.shiftKey || !(isMac ? event.metaKey : event.ctrlKey)) {
    return shouldOpenWorkspacePortInTopoBrowser(settings)
  }
  return modifierClickOpensPortInTopo(settings)
}
