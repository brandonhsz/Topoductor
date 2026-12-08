import type { RuntimeAccessMode } from '../../../../../../shared/remote-runtime/pairing/runtime-access-mode'
import { ToggleGroup, ToggleGroupItem } from '../../../ui/toggle-group'
import { useTranslate } from '@/i18n/use-translate'

type RuntimeAccessModeToggleProps = {
  value: RuntimeAccessMode
  disabled?: boolean
  className?: string
  ariaLabel?: string
  ariaLabelledBy?: string
  onValueChange: (access: RuntimeAccessMode) => void
}

export function RuntimeAccessModeToggle({
  value,
  disabled,
  className,
  ariaLabel,
  ariaLabelledBy,
  onValueChange
}: RuntimeAccessModeToggleProps): React.JSX.Element {
  const t = useTranslate()
  return (
    <ToggleGroup
      type="single"
      variant="segmented"
      size="sm"
      spacing={1}
      className={className}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        if (next === 'full' || next === 'limited') {
          onValueChange(next)
        }
      }}
    >
      <ToggleGroupItem value="full" className="flex-1">
        {t('auto.components.settings.RuntimeAccessModeToggle.full', 'Full')}
      </ToggleGroupItem>
      <ToggleGroupItem value="limited" className="flex-1">
        {t('auto.components.settings.RuntimeAccessModeToggle.limited', 'Limited')}
      </ToggleGroupItem>
    </ToggleGroup>
  )
}

export function useRuntimeAccessModeDescription(): (access: RuntimeAccessMode) => string {
  const t = useTranslate()
  return (access) =>
    access === 'limited'
      ? t(
          'auto.components.settings.RuntimeAccessModeToggle.limitedHelp',
          'Can create workspaces, terminals and agent sessions here and use only those. No access to this computer’s own workspaces, projects, settings, accounts or skills; setup scripts never run.'
        )
      : t(
          'auto.components.settings.RuntimeAccessModeToggle.fullHelp',
          'Can use everything on this Topo, as you can.'
        )
}

/** The new link's access choice, with what it allows. */
export function RuntimePairingAccessField({
  access,
  onAccessChange
}: {
  access: RuntimeAccessMode
  onAccessChange: (access: RuntimeAccessMode) => void
}): React.JSX.Element {
  const t = useTranslate()
  const describeAccess = useRuntimeAccessModeDescription()
  return (
    <div className="space-y-2">
      <div id="runtime-pairing-access-label" className="text-sm font-medium">
        {t('auto.components.settings.RuntimePairingUrlGenerator.accessLabel', 'Access')}
      </div>
      <RuntimeAccessModeToggle
        className="w-full"
        ariaLabelledBy="runtime-pairing-access-label"
        value={access}
        onValueChange={onAccessChange}
      />
      <p className="text-xs text-muted-foreground">{describeAccess(access)}</p>
    </div>
  )
}
