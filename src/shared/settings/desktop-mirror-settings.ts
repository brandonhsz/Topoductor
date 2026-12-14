import type { PersistedUIState } from '../topo-profiles/persisted-ui-state-types'
import type { GlobalSettings } from './global-settings-types'

/** How a Topo Cloud web session follows its host's desktop app, chosen when it is turned on. */
export type DesktopMirrorChoice = { settings: boolean; layout: boolean }

export const NO_DESKTOP_MIRROR: DesktopMirrorChoice = { settings: false, layout: false }

/** Appearance and editing preferences a browser can take from the host's desktop app and write back.
 *  Machine paths, accounts, secrets and host-owned keys stay out: those have their own routes. */
export const DESKTOP_MIRROR_SETTING_KEYS = [
  'theme',
  'appFontFamily',
  'uiLanguage',
  'pluginAppThemeLight',
  'pluginAppThemeDark',
  'leftSidebarAppearanceMode',
  'leftSidebarTintColor',
  'leftSidebarTintOpacity',
  'appRailAutoHide',
  'rightSidebarOpenByDefault',
  'showArtifactsButton',
  'showAutomationsButton',
  'showSkillsButton',
  'showTasksButton',
  'showPinnedWorktreesInGroups',
  'showGitIgnoredFiles',
  'compactWorktreeCards',
  'experimentalAppRail',
  'experimentalActivityCenter',
  'confirmClosePinnedTab',
  'ctrlTabOrderMode',
  'tabAutoGenerateTitle',
  'editorAutoSave',
  'editorAutoSaveDelayMs',
  'editorInlineBlame',
  'editorMinimapEnabled',
  'editorPreviewTabsEnabled',
  'editorWordWrap',
  'diffCollapseUnchangedRegions',
  'diffDefaultView',
  'diffWordWrap',
  'combinedDiffFileTreeVisibleByDefault',
  'sourceControlViewMode',
  'markdownDefaultViewMode',
  'markdownReviewToolsEnabled',
  'richMarkdownSpellcheckEnabled',
  'nativeChatComposerSpellcheck',
  'nativeChatComposerDetails',
  'nativeChatInlineVisuals',
  'nativeChatLinkPreviews',
  'terminalFontFamily',
  'terminalFontSize',
  'terminalFontWeight',
  'terminalFontWeightBold',
  'terminalLineHeight',
  'terminalLigatures',
  'terminalCursorStyle',
  'terminalCursorBlink',
  'terminalCursorOpacity',
  'terminalBackgroundOpacity',
  'terminalActivePaneOpacity',
  'terminalInactivePaneOpacity',
  'terminalPaneOpacityTransitionMs',
  'terminalPaddingX',
  'terminalPaddingY',
  'terminalMinimumContrastRatio',
  'terminalCustomThemes',
  'terminalThemeDark',
  'terminalThemeLight',
  'terminalUseSeparateLightTheme',
  'terminalScrollSensitivity',
  'terminalFastScrollSensitivity',
  'terminalTuiScrollSensitivity',
  'terminalClipboardOnSelect',
  'terminalRightClickToPaste',
  'terminalFocusFollowsMouse',
  'terminalMouseHideWhileTyping',
  'terminalLinkClickBehavior',
  'terminalLinkActionPopoverEnabled',
  'terminalUrlMiddleClickBehavior',
  'terminalInlineImages',
  'terminalDroppedImagesPreview'
] as const satisfies readonly (keyof GlobalSettings)[]

export type DesktopMirrorSettingKey = (typeof DESKTOP_MIRROR_SETTING_KEYS)[number]
export type DesktopMirrorSettings = Partial<Pick<GlobalSettings, DesktopMirrorSettingKey>>

/** Per-window layout a mirroring browser shares with the desktop instead of keeping its own. Host-relative
 *  keys (host filters, host orders) stay local: the browser and the desktop name hosts differently. */
export const DESKTOP_MIRROR_UI_FIELDS = [
  'manualRepoOrder',
  'sidebarOpen',
  'uiZoomLevel',
  'activityBarPosition',
  'activityBarOrder',
  'activityBarBotOrder',
  'activityBarHidden',
  'showAgentModels',
  'agentsFilterRepoIds',
  'agentsHideWorkspacesFromOtherDevices',
  'agentsHideAutomationGeneratedWorkspaces',
  'agentsHideCliCreatedWorkspaces',
  'hideBotCreatedWorkspaces',
  'botSidebarView',
  'agentsShowChildAgents',
  'agentsCompactMode',
  'agentsShowSearch',
  'agentsReadFilter',
  'agentsGroupBy'
] as const satisfies readonly (keyof PersistedUIState)[]

export type DesktopMirrorUiField = (typeof DESKTOP_MIRROR_UI_FIELDS)[number]
export type DesktopMirrorUi = Partial<Pick<PersistedUIState, DesktopMirrorUiField>>

function isJsonValue(value: unknown): boolean {
  if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) {
    return typeof value !== 'number' || Number.isFinite(value)
  }
  if (Array.isArray(value)) {
    return value.every(isJsonValue)
  }
  return typeof value === 'object' && Object.values(value).every(isJsonValue)
}

function kindOf(value: unknown): string {
  return value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value
}

/** Keeps only allowed keys whose values are plain JSON and, where the reference holds one, of the same
 *  kind, so a browser cannot write a shape the desktop would choke on. */
export function pickMirrorValues<K extends string>(
  keys: readonly K[],
  source: unknown,
  reference: Partial<Record<K, unknown>> = {}
): Partial<Record<K, unknown>> {
  if (source === null || typeof source !== 'object' || Array.isArray(source)) {
    return {}
  }
  const fields = new Map(Object.entries(source))
  const picked: Partial<Record<K, unknown>> = {}
  for (const key of keys) {
    if (!fields.has(key)) {
      continue
    }
    const value = fields.get(key)
    const current = reference[key]
    const sameKind =
      current === undefined ||
      value === null ||
      current === null ||
      kindOf(current) === kindOf(value)
    if (value !== undefined && isJsonValue(value) && sameKind) {
      picked[key] = value
    }
  }
  return picked
}

export function pickDesktopMirrorSettings(
  source: unknown,
  reference?: Partial<Record<DesktopMirrorSettingKey, unknown>>
): DesktopMirrorSettings {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: allowlisted keys holding JSON of the desktop's own kind.
  return pickMirrorValues(DESKTOP_MIRROR_SETTING_KEYS, source, reference) as DesktopMirrorSettings
}

export function pickDesktopMirrorUi(
  source: unknown,
  reference?: Partial<Record<DesktopMirrorUiField, unknown>>
): DesktopMirrorUi {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: allowlisted keys holding JSON of the desktop's own kind.
  return pickMirrorValues(DESKTOP_MIRROR_UI_FIELDS, source, reference) as DesktopMirrorUi
}

/** Parses the `mirror=settings,layout` the Topo Cloud sessions page adds to a web client link. */
export function parseDesktopMirrorChoice(value: string | null | undefined): DesktopMirrorChoice {
  const parts = new Set((value ?? '').split(',').map((part) => part.trim()))
  return { settings: parts.has('settings'), layout: parts.has('layout') }
}

export function formatDesktopMirrorChoice(choice: DesktopMirrorChoice): string {
  return [choice.settings ? 'settings' : '', choice.layout ? 'layout' : '']
    .filter(Boolean)
    .join(',')
}
