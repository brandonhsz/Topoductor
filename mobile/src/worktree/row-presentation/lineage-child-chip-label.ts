import { formatLineageChildLabel } from '../../../../src/shared/sidebar-list/lineage-child-label'
import type { Translate } from '../../i18n/mobile-i18n'

/** The parent row's chip: "2 children", "2 delegates" or "1 child · 2 delegates", like the desktop. */
export function lineageChildChipLabel(
  t: Translate,
  childCount: number,
  delegatedChildCount: number | undefined
): string {
  return formatLineageChildLabel(childCount, delegatedChildCount, {
    children: (count) =>
      count === 1
        ? t('components.worktreeListRow.children_one', '{{count}} child', { count })
        : t('components.worktreeListRow.children_other', '{{count}} children', { count }),
    delegates: (count) =>
      count === 1
        ? t('components.worktreeListRow.delegates_one', '{{count}} delegate', { count })
        : t('components.worktreeListRow.delegates_other', '{{count}} delegates', { count })
  })
}
