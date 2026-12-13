import {
  canSourceOwnerOpenInTopo,
  type HttpLinkActionDestinations
} from '@/lib/browser/navigation/http-link-destinations'
import type { HttpLinkSourceOwner } from '@/lib/browser/navigation/http-link-routing'
import { translate } from '@/i18n/i18n'

export function isMacPlatform(): boolean {
  return navigator.userAgent.includes('Mac')
}

export function getTerminalFileOpenHint(showActions = true): string {
  if (isMacPlatform()) {
    return showActions
      ? translate(
          'auto.components.terminal.pane.linkOpenHints.fileMacActions',
          'Click for actions, ⌘+click to open, or ⇧⌘+click for default app'
        )
      : translate(
          'auto.components.terminal.pane.linkOpenHints.fileMac',
          '⌘+click to open, or ⇧⌘+click for default app'
        )
  }
  return showActions
    ? translate(
        'auto.components.terminal.pane.linkOpenHints.fileOtherActions',
        'Click for actions, Ctrl+click to open, or Shift+Ctrl+click for default app'
      )
    : translate(
        'auto.components.terminal.pane.linkOpenHints.fileOther',
        'Ctrl+click to open, or Shift+Ctrl+click for default app'
      )
}

<<<<<<< HEAD
export function getTerminalTopoFileOpenHint(showActions = true): string {
  const prefix = showActions ? 'Click for actions or ' : ''
  return isMacPlatform()
    ? `${prefix}⌘+click to open in Topo`
    : `${prefix}Ctrl+click to open in Topo`
=======
export function getTerminalOrcaFileOpenHint(showActions = true): string {
  if (isMacPlatform()) {
    return showActions
      ? translate(
          'auto.components.terminal.pane.linkOpenHints.orcaFileMacActions',
          'Click for actions or ⌘+click to open in Orca'
        )
      : translate(
          'auto.components.terminal.pane.linkOpenHints.orcaFileMac',
          '⌘+click to open in Orca'
        )
  }
  return showActions
    ? translate(
        'auto.components.terminal.pane.linkOpenHints.orcaFileOtherActions',
        'Click for actions or Ctrl+click to open in Orca'
      )
    : translate(
        'auto.components.terminal.pane.linkOpenHints.orcaFileOther',
        'Ctrl+click to open in Orca'
      )
>>>>>>> 6ae0ad328c5891000f723f4fa002d8fa369b1fab
}

// Why: Shift+modifier on a local HTML file always takes the other link-routing destination.
export function getTerminalHtmlFileOpenHint(
  destinations: HttpLinkActionDestinations,
  showActions = true
): string {
  return getTerminalUrlOpenHint({
    openLinksInApp: destinations.primary === 'topo',
    modifierInverts: true,
    showActions
  })
}

export type TerminalUrlOpenHintOptions = {
  openLinksInApp?: boolean
  modifierInverts?: boolean
  showActions?: boolean
}

// Why: remote owners advertise Topo only when their existing browser route is eligible.
export function terminalUrlOpenHintOptionsFor(
  settings:
    | {
        openLinksInApp?: boolean
        openLinksInAppModifierInverts?: boolean
        activeRuntimeEnvironmentId?: string | null
      }
    | null
    | undefined,
  sourceOwner?: HttpLinkSourceOwner,
  canOpenOwnedBrowser = false
): TerminalUrlOpenHintOptions {
  const sourceCanOpenInTopo = sourceOwner
    ? canSourceOwnerOpenInTopo(sourceOwner, canOpenOwnedBrowser)
    : !settings?.activeRuntimeEnvironmentId?.trim()
  return {
    openLinksInApp: settings?.openLinksInApp === true,
    modifierInverts: settings?.openLinksInAppModifierInverts === true && sourceCanOpenInTopo
  }
}

// With inversion, Shift means the other destination; name the resolved one instead of always promising the system browser.
export function getTerminalUrlOpenHint(options: TerminalUrlOpenHintOptions = {}): string {
<<<<<<< HEAD
  const invertsToTopo = options.modifierInverts === true && options.openLinksInApp !== true
  const prefix = terminalLinkActionHintPrefix(options.showActions !== false)
  if (invertsToTopo) {
    return isMacPlatform()
      ? `${prefix}⌘+click to open, or ⇧⌘+click to open in Topo`
      : `${prefix}Ctrl+click to open, or Shift+Ctrl+click to open in Topo`
=======
  const invertsToOrca = options.modifierInverts === true && options.openLinksInApp !== true
  const showActions = options.showActions !== false
  if (invertsToOrca) {
    if (isMacPlatform()) {
      return showActions
        ? translate(
            'auto.components.terminal.pane.linkOpenHints.urlInvertOrcaMacActions',
            'Click for actions, ⌘+click to open, or ⇧⌘+click to open in Orca'
          )
        : translate(
            'auto.components.terminal.pane.linkOpenHints.urlInvertOrcaMac',
            '⌘+click to open, or ⇧⌘+click to open in Orca'
          )
    }
    return showActions
      ? translate(
          'auto.components.terminal.pane.linkOpenHints.urlInvertOrcaOtherActions',
          'Click for actions, Ctrl+click to open, or Shift+Ctrl+click to open in Orca'
        )
      : translate(
          'auto.components.terminal.pane.linkOpenHints.urlInvertOrcaOther',
          'Ctrl+click to open, or Shift+Ctrl+click to open in Orca'
        )
>>>>>>> 6ae0ad328c5891000f723f4fa002d8fa369b1fab
  }
  if (isMacPlatform()) {
    return showActions
      ? translate(
          'auto.components.terminal.pane.linkOpenHints.urlSystemMacActions',
          'Click for actions, ⌘+click to open, or ⇧⌘+click for system browser'
        )
      : translate(
          'auto.components.terminal.pane.linkOpenHints.urlSystemMac',
          '⌘+click to open, or ⇧⌘+click for system browser'
        )
  }
  return showActions
    ? translate(
        'auto.components.terminal.pane.linkOpenHints.urlSystemOtherActions',
        'Click for actions, Ctrl+click to open, or Shift+Ctrl+click for system browser'
      )
    : translate(
        'auto.components.terminal.pane.linkOpenHints.urlSystemOther',
        'Ctrl+click to open, or Shift+Ctrl+click for system browser'
      )
}

export function getTerminalUrlSystemBrowserHint(): string {
  return isMacPlatform()
    ? translate(
        'auto.components.terminal.pane.linkOpenHints.urlSystemOnlyMac',
        '⇧⌘+click for system browser'
      )
    : translate(
        'auto.components.terminal.pane.linkOpenHints.urlSystemOnlyOther',
        'Shift+Ctrl+click for system browser'
      )
}

// Invert the hint too when plain click already opens the system browser.
<<<<<<< HEAD
export function getTerminalUrlTopoBrowserHint(): string {
  return isMacPlatform() ? '⇧⌘+click to open in Topo' : 'Shift+Ctrl+click to open in Topo'
=======
export function getTerminalUrlOrcaBrowserHint(): string {
  return isMacPlatform()
    ? translate(
        'auto.components.terminal.pane.linkOpenHints.urlOrcaOnlyMac',
        '⇧⌘+click to open in Orca'
      )
    : translate(
        'auto.components.terminal.pane.linkOpenHints.urlOrcaOnlyOther',
        'Shift+Ctrl+click to open in Orca'
      )
>>>>>>> 6ae0ad328c5891000f723f4fa002d8fa369b1fab
}

export function getTerminalWorktreePathOpenHint(
  canOpenWithSystemDefault: boolean,
  showActions = true
): string {
  if (!canOpenWithSystemDefault) {
    if (isMacPlatform()) {
      return showActions
        ? translate(
            'auto.components.terminal.pane.linkOpenHints.worktreeMacActions',
            'Click for actions or ⌘+click to switch workspace'
          )
        : translate(
            'auto.components.terminal.pane.linkOpenHints.worktreeMac',
            '⌘+click to switch workspace'
          )
    }
    return showActions
      ? translate(
          'auto.components.terminal.pane.linkOpenHints.worktreeOtherActions',
          'Click for actions or Ctrl+click to switch workspace'
        )
      : translate(
          'auto.components.terminal.pane.linkOpenHints.worktreeOther',
          'Ctrl+click to switch workspace'
        )
  }

  if (isMacPlatform()) {
    return showActions
      ? translate(
          'auto.components.terminal.pane.linkOpenHints.worktreeFinderMacActions',
          'Click for actions, ⌘+click to switch workspace, or ⇧⌘+click to open in Finder'
        )
      : translate(
          'auto.components.terminal.pane.linkOpenHints.worktreeFinderMac',
          '⌘+click to switch workspace, or ⇧⌘+click to open in Finder'
        )
  }
  return showActions
    ? translate(
        'auto.components.terminal.pane.linkOpenHints.worktreeFolderOtherActions',
        'Click for actions, Ctrl+click to switch workspace, or Shift+Ctrl+click to open folder'
      )
    : translate(
        'auto.components.terminal.pane.linkOpenHints.worktreeFolderOther',
        'Ctrl+click to switch workspace, or Shift+Ctrl+click to open folder'
      )
}
