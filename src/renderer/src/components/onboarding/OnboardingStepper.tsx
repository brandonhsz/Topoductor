import { Check } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { stepTooltipLabels } from './onboarding-step-copy'
import type { STEPS } from './use-onboarding-flow-types'

type OnboardingStepperProps = {
  /** The reachable steps, with each one's index in STEPS. */
  progressSteps: readonly { step: (typeof STEPS)[number]; index: number }[]
  stepIndex: number
  /** The treatment's Chat or Terminal page: bars only, with no labels. */
  bare: boolean
  onJump: (stepIndex: number) => void
}

/** Named onboarding steps: a rail on wide screens, a scrolling row on narrow ones; each jumps to its step. */
export function OnboardingStepper({
  progressSteps,
  stepIndex,
  bare,
  onJump
}: OnboardingStepperProps): React.JSX.Element {
  const t = useTranslate()
  return (
    <nav
      aria-label={t('components.onboarding.flow.stepperLabel', 'Onboarding steps')}
      className={cn(
        'flex min-w-0',
        bare
          ? 'items-center gap-2'
          : 'scrollbar-none -mx-1 gap-1 overflow-x-auto px-1 py-0.5 md:mx-0 md:flex-col md:gap-0.5 md:overflow-visible md:px-0'
      )}
    >
      {progressSteps.map(({ step, index: realStepIndex }, progressIdx) => {
        const isActive = realStepIndex === stepIndex
        const isDone = realStepIndex < stepIndex
        const label = stepTooltipLabels[step.id].value
        // One button shape on every page so the focused step survives the treatment's bare stepper.
        return (
          <button
            key={step.id}
            type="button"
            className={cn(
              'relative shrink-0 outline-none transition-all duration-300 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card',
              bare
                ? cn(
                    // Expand the invisible hit area while keeping the bars 4px tall.
                    'h-1 rounded-full before:absolute before:-inset-x-1 before:-inset-y-2',
                    isActive
                      ? 'w-10 bg-foreground'
                      : isDone
                        ? 'w-6 bg-muted-foreground/70 hover:bg-foreground/80'
                        : 'w-6 bg-muted-foreground/25 hover:bg-muted-foreground/45'
                  )
                : cn(
                    'flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[13px] md:px-2.5 md:py-2',
                    isActive
                      ? 'bg-card font-semibold text-foreground shadow-xs ring-1 ring-border'
                      : isDone
                        ? 'text-foreground hover:bg-accent hover:text-accent-foreground'
                        : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
                  )
            )}
            aria-label={t(
              'auto.components.onboarding.OnboardingFlow.adaa0aa627',
              'Go to onboarding step {{value0}}: {{value1}}',
              { value0: progressIdx + 1, value1: label }
            )}
            aria-current={isActive ? 'step' : undefined}
            onClick={() => onJump(realStepIndex)}
          >
            <span
              aria-hidden
              className={cn(
                'flex size-5 shrink-0 items-center justify-center rounded-full border text-3xs font-semibold',
                bare && 'hidden',
                isActive
                  ? 'border-primary bg-primary text-primary-foreground'
                  : isDone
                    ? 'border-transparent bg-primary/15 text-primary'
                    : 'border-muted-foreground/40'
              )}
            >
              {isDone ? <Check className="size-3" strokeWidth={3} /> : progressIdx + 1}
            </span>
            <span
              aria-hidden
              className={cn(
                'whitespace-nowrap',
                bare ? 'hidden' : isActive ? 'inline' : 'hidden md:inline'
              )}
            >
              {label}
            </span>
          </button>
        )
      })}
    </nav>
  )
}
