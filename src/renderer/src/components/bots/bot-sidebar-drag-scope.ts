import type { useBotSidebarList } from './use-bot-sidebar-list'

type DraggableList = Pick<ReturnType<typeof useBotSidebarList>, 'grouped'>

/** Any sort can be dragged (a drag outside Manual switches to it); the grid has no drag. */
export function botSidebarDragScope(
  { grouped }: DraggableList,
  { searchOpen, gridLayout }: { searchOpen: boolean; gridLayout: boolean }
): { canReorder: boolean; canDragFolders: boolean } {
  const canReorder = !searchOpen && !gridLayout
  return { canReorder, canDragFolders: canReorder && (grouped?.rootIds.length ?? 0) > 1 }
}
