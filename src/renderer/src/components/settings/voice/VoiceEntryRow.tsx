import { X } from 'lucide-react'
import { Button } from '../../ui/button'

/** One saved "this → that" pair with its remove button. */
export function VoiceEntryRow({
  from,
  to,
  removeLabel,
  onRemove
}: {
  from: string
  to: string
  removeLabel: string
  onRemove: () => void
}): React.JSX.Element {
  return (
    <li className="flex items-center gap-2 py-1 text-xs">
      <span className="max-w-40 shrink-0 truncate">{from}</span>
      <span aria-hidden="true" className="text-muted-foreground">
        →
      </span>
      <span className="min-w-0 flex-1 truncate text-muted-foreground" title={to}>
        {to}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs-round"
        aria-label={removeLabel}
        onClick={onRemove}
      >
        <X />
      </Button>
    </li>
  )
}
