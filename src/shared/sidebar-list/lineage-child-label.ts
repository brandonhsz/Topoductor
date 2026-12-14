export type LineageChildLabelFormat = {
  children: (count: number) => string
  delegates: (count: number) => string
}

/** A parent's child chip: "2 children", "2 delegates" or "1 child · 2 delegates". */
export function formatLineageChildLabel(
  childCount: number,
  delegatedChildCount: number | undefined,
  format: LineageChildLabelFormat
): string {
  const delegates = Math.min(Math.max(0, delegatedChildCount ?? 0), childCount)
  const children = childCount - delegates
  const parts: string[] = []
  if (children > 0) {
    parts.push(format.children(children))
  }
  if (delegates > 0) {
    parts.push(format.delegates(delegates))
  }
  return parts.join(' · ')
}
