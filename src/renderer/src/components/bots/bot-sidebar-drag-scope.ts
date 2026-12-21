import type { useBotSidebarList } from './use-bot-sidebar-list'

type DraggableList = Pick<ReturnType<typeof useBotSidebarList>, 'manual' | 'grouped' | 'layout'>

/** Only the saved order can be dragged, as for workspaces; the grid has no drag. */
export function botSidebarDragScope(
  { manual, grouped, layout }: DraggableList,
  { searchOpen, gridLayout }: { searchOpen: boolean; gridLayout: boolean }
): { canReorder: boolean; draggable: boolean; canDragFolders: boolean } {
  const allowed = !searchOpen && !gridLayout
  const folders = layout.folders.length
  return {
    canReorder: allowed && manual,
    draggable: allowed && (manual || folders > 0),
    canDragFolders: allowed && (manual ? (grouped?.rootIds.length ?? 0) : folders) > 1
  }
}
