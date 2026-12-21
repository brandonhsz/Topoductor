import React, { useRef } from 'react'
import { Brain, LayoutGrid, Workflow } from 'lucide-react'
import { useAppStoreFields, useAppStoreKey } from '@/store/use-app-store-keys'
import { appStoreActions } from '@/store/actions'
import { useTranslate } from '@/i18n/use-translate'
import { usePluginPanels } from '@/store/plugins/catalog/plugin-contribution-catalog'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  appRailDestinationIcon,
  appRailDestinationLabel
} from '@/components/app-rail/app-rail-destination-display'
import {
  activateRailDestination,
  isRailDestinationId,
  selectShownRailDestinationsKey,
  shownRailDestinationsFromKey
} from '@/components/app-rail/app-rail-destinations'
import { resolvePluginPanelIcon } from '@/components/right-sidebar/plugin-panels/plugin-panel-activity-items'
import {
  openPluginPanelFromSidebar,
  sidebarPluginPanels
} from '@/components/sidebar/PluginPanelSidebarEntries'
import { useLocalBrainSky } from './use-local-brain-sky'

/** The app's pages behind one footer button, so the list starts at Topos and Workspaces (Topo shell layout). */
export function TopoDestinationsMenu(): React.JSX.Element {
  const t = useTranslate()
  const destinationsKey = useAppStoreFields(
    ['settings', 'appRailPreview'],
    selectShownRailDestinationsKey
  )
  const currentDestination = useAppStoreKey('activeView', (view) =>
    isRailDestinationId(view) ? view : null
  )
  const destinations = shownRailDestinationsFromKey(destinationsKey)
  const harnessActive = useAppStoreKey('activeView', (view) => view === 'harness')
  const hasWorkspace = useAppStoreKey('activeWorktreeId', (id) => id !== null)
  const pluginPanels = sidebarPluginPanels(usePluginPanels())
  const sky = useLocalBrainSky()
  // Automations focuses its own title; the menu must not take focus back to its trigger.
  const yieldCloseFocusRef = useRef(false)
  const label = t('appRail.toolsLabel', 'App tools')

  return (
    <>
      <DropdownMenu modal={false}>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button
                variant={currentDestination || harnessActive ? 'secondary' : 'ghost'}
                size="icon-xs"
                type="button"
                aria-label={label}
                className="text-muted-foreground"
                data-topo-destinations-trigger=""
              >
                <LayoutGrid className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={4}>
            {label}
          </TooltipContent>
        </Tooltip>
        <DropdownMenuContent
          side="top"
          align="start"
          sideOffset={8}
          className="w-52"
          onCloseAutoFocus={(event) => {
            if (yieldCloseFocusRef.current) {
              yieldCloseFocusRef.current = false
              event.preventDefault()
            }
          }}
        >
          {destinations.map((id) => (
            <DropdownMenuItem
              key={id}
              aria-current={currentDestination === id ? 'page' : undefined}
              onSelect={() => {
                yieldCloseFocusRef.current = id === 'automations'
                activateRailDestination(id)
              }}
            >
              {appRailDestinationIcon(id, 14)}
              {appRailDestinationLabel(id, t)}
            </DropdownMenuItem>
          ))}
          <DropdownMenuItem
            aria-current={harnessActive ? 'page' : undefined}
            onSelect={() => appStoreActions.openHarnessPage()}
          >
            <Workflow size={14} aria-hidden />
            {t('auto.components.sidebar.SidebarNav.harness', 'Workflows')}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={sky.show}>
            <Brain size={14} aria-hidden />
            {t('settings.brain.title', 'Second Brain')}
          </DropdownMenuItem>
          {pluginPanels.length > 0 ? <DropdownMenuSeparator /> : null}
          {pluginPanels.map((panel) => {
            const Icon = resolvePluginPanelIcon(panel.icon)
            return (
              <DropdownMenuItem
                key={panel.tabKey}
                disabled={!hasWorkspace}
                onSelect={() => openPluginPanelFromSidebar(panel.tabKey)}
              >
                <Icon size={14} />
                <span className="truncate">{panel.title}</span>
              </DropdownMenuItem>
            )
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      {sky.dialog}
    </>
  )
}
