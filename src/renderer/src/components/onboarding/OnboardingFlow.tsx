import { OnboardingLanguageSwitcher } from './OnboardingLanguageSwitcher'
import { useOnboardingLanguageOffer } from './use-onboarding-language-offer'
import { useCallback, useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/class-names'
import { isEditableTarget } from '@/lib/text-input/focus/editable-target'
import {
  getScreenSubmitModifierLabel,
  isScreenSubmitShortcut
} from '@/lib/keyboard/screen-submit-shortcut'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { OnboardingState } from '../../../../shared/onboarding/onboarding-state-types'
import { AgentStep } from './AgentStep'
import { ThemeStep } from './ThemeStep'
import { NotificationStep } from './NotificationStep'
import { IntegrationsStep } from './IntegrationsStep'
import { WindowsTerminalStep } from './WindowsTerminalStep'
import { useOnboardingFlow } from './use-onboarding-flow'
import { OnboardingSkipConfirmationDialog } from './OnboardingSkipConfirmationDialog'
import { OnboardingFooter } from './OnboardingFooter'
import {
  isDialogOpenOverOnboarding,
  shouldRequestOnboardingSkipConfirmation
} from './onboarding-dismiss-target'
import logo from '../../../../../resources/logo.svg'
import { useTranslate } from '@/i18n/use-translate'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { useScrollEdgeFades } from '@/lib/list-interaction/use-scroll-edge-fades'
import { AgentSurfaceStep } from './AgentSurfaceStep'
import { OnboardingLanguageLoading } from './OnboardingLanguageLoading'
import { stepCopy } from './onboarding-step-copy'
import { OnboardingStepper } from './OnboardingStepper'

type OnboardingFlowProps = {
  onboarding: OnboardingState
  onOnboardingChange: (state: OnboardingState) => void
}

export default function OnboardingFlow({
  onboarding,
  onOnboardingChange
}: OnboardingFlowProps): React.JSX.Element {
  const t = useTranslate()
  const flow = useOnboardingFlow(onboarding, onOnboardingChange)
  const stepFades = useScrollEdgeFades<HTMLDivElement>()
  const continueShortcutModifierLabel = getScreenSubmitModifierLabel()
  const { currentStep, stepIndex, busyLabel } = flow
  const { canNavigate, waitingForSettings } = flow
  const { progressSteps, progressStepIndex, jumpToStep } = flow
  const noChatAgentDetected =
    !flow.isDetectingAgents && flow.chatDetected !== null && flow.chatDetected.length === 0
  const copy =
    currentStep.id === 'agent' && flow.agentSurface === 'chat'
      ? stepCopy.agent_chat
      : stepCopy[currentStep.id]
  const shouldShowSetUpLater = currentStep.id !== 'notifications'
  const shouldShowFooterBusy = Boolean(busyLabel)
  const footerPrimaryLabel =
    busyLabel ??
    (currentStep.id === 'notifications' && !flow.hasSelectedWorkspace
      ? t('components.onboarding.flow.actions.addFirstProject', 'Add your first project')
      : t('components.onboarding.flow.actions.continue', 'Continue'))
  const languageOffer = useOnboardingLanguageOffer(onboarding.lastCompletedStep)
  const [languagePickerOpen, setLanguagePickerOpen] = useState(false)
  const [skipConfirmOpen, setSkipConfirmOpen] = useState(false)
  if (waitingForSettings && (skipConfirmOpen || languagePickerOpen)) {
    setSkipConfirmOpen(false)
    setLanguagePickerOpen(false)
  }
  const skipConfirmAdvancedViaRef = useRef<'button' | 'keyboard'>('button')
  const { next: flowNext, dismissOnboarding: flowDismissOnboarding } = flow

  const requestSkipConfirmation = useCallback(
    (advancedVia: 'button' | 'keyboard') => {
      if (!canNavigate() || busyLabel || skipConfirmOpen || languagePickerOpen) {
        return
      }
      skipConfirmAdvancedViaRef.current = advancedVia
      setSkipConfirmOpen(true)
    },
    [busyLabel, canNavigate, skipConfirmOpen, languagePickerOpen]
  )

  const confirmSkipOnboarding = useCallback(() => {
    const advancedVia = skipConfirmAdvancedViaRef.current
    setSkipConfirmOpen(false)
    void flowDismissOnboarding(advancedVia)
  }, [flowDismissOnboarding])

  // Depend on stable callbacks/step ID so the changing flow object cannot churn the key listener.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!canNavigate() || languagePickerOpen || skipConfirmOpen || isDialogOpenOverOnboarding()) {
        return
      }
      // Do not submit while typing in clone URL or another editable field.
      if (isEditableTarget(event.target)) {
        return
      }
      // Continue uses the screen submit shortcut rather than configurable app-command bindings.
      if (!isScreenSubmitShortcut(event)) {
        return
      }
      event.preventDefault()
      void flowNext('keyboard')
    }
    addAppKeyListener('keydown', onKeyDown)
    return () => removeAppKeyListener('keydown', onKeyDown)
  }, [canNavigate, flowNext, languagePickerOpen, skipConfirmOpen])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (
        event.key !== 'Escape' ||
        isImeOwnedKeyboardEvent(event) ||
        skipConfirmOpen ||
        languagePickerOpen ||
        isDialogOpenOverOnboarding()
      ) {
        return
      }
      event.preventDefault()
      requestSkipConfirmation('keyboard')
    }
    addAppKeyListener('keydown', onKeyDown)
    return () => removeAppKeyListener('keydown', onKeyDown)
  }, [requestSkipConfirmation, skipConfirmOpen, languagePickerOpen])

  if (waitingForSettings) {
    return <OnboardingLanguageLoading />
  }

  return (
    <TooltipProvider skipDelayDuration={0}>
      <div
        className="fixed inset-0 z-[100] flex items-center justify-center overflow-hidden bg-black/50 p-4 text-foreground"
        data-onboarding-overlay
        onPointerDown={(event) => {
          if (!shouldRequestOnboardingSkipConfirmation(event)) {
            return
          }
          requestSkipConfirmation('button')
        }}
      >
        <div
          className="absolute inset-x-0 top-0 h-8"
          style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
        />

        <section
          ref={flow.setLifecycleRootRef}
          role="dialog"
          aria-label={t('auto.components.onboarding.OnboardingFlow.277ba45540', 'Topo onboarding')}
          aria-modal="true"
          data-onboarding-modal
          className={cn(
            'relative flex h-[calc(100vh-2rem)] max-h-[960px] min-h-0 w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-[0_10px_24px_rgba(0,0,0,0.18)] transition-[max-width] duration-[760ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
            'max-w-[1100px]'
          )}
        >
          <div className="grid h-full min-h-0 grid-rows-[auto_minmax(0,1fr)] md:grid-cols-[232px_minmax(0,1fr)] md:grid-rows-1">
            <aside className="flex min-w-0 flex-col gap-3 border-b border-border bg-muted/40 px-4 pb-3 pt-4 sm:px-6 md:gap-7 md:border-b-0 md:border-r md:px-4 md:pb-5 md:pt-6">
              <div className="flex items-center justify-between gap-3 md:contents">
                <div className="flex items-center gap-2.5 text-base font-semibold tracking-tight md:px-1.5">
                  <img
                    src={logo}
                    alt=""
                    aria-hidden="true"
                    className="h-7 w-auto shrink-0 invert dark:invert-0"
                  />
                  <span>{t('auto.components.onboarding.OnboardingFlow.a249f81538', 'Topo')}</span>
                </div>
                <div className="min-w-0 md:order-last md:mt-auto">
                  <OnboardingLanguageSwitcher
                    offer={languageOffer}
                    open={languagePickerOpen}
                    onOpenChange={setLanguagePickerOpen}
                  />
                </div>
              </div>
              <OnboardingStepper
                progressSteps={progressSteps}
                stepIndex={stepIndex}
                onJump={jumpToStep}
              />
            </aside>

            <div className="relative flex min-h-0 min-w-0 flex-col pb-5 sm:pb-6">
              <div aria-hidden className="absolute inset-x-0 top-0 h-[3px] bg-muted max-md:hidden">
                <div
                  className="h-full rounded-r-full bg-primary/80 transition-[width] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
                  style={{ width: `${((progressStepIndex + 1) / progressSteps.length) * 100}%` }}
                />
              </div>

              <div className="mt-6 shrink-0 px-5 sm:px-8 md:mt-9 md:px-10">
                <div className="mb-2 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
                  {stepIndex === 0
                    ? t('auto.components.onboarding.OnboardingFlow.1b5e182e9f', 'Welcome to Topo')
                    : t('components.onboarding.flow.stepEyebrow', 'Step {{current}} of {{total}}', {
                        current: progressStepIndex + 1,
                        total: progressSteps.length
                      })}
                </div>
                <h1 className="text-2xl font-semibold leading-[1.15] tracking-tight text-foreground sm:text-[30px]">
                  {copy.title}
                </h1>
                {copy.subtitle ? (
                  <p className="mt-2 max-w-[600px] text-sm leading-relaxed text-muted-foreground sm:text-[15px]">
                    {copy.subtitle}
                  </p>
                ) : null}
              </div>

              <div
                ref={stepFades.ref}
                className={cn(
                  'min-h-0 flex-1 transition-[margin-top] duration-[760ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
                  // Agent permissions stay outside the capped grid scroll; other steps use the outer scroller.
                  currentStep.id === 'agent'
                    ? 'mt-8 flex flex-col overflow-hidden px-5 sm:px-8 md:px-10'
                    : cn(
                        'scrollbar-sleek mt-8 overflow-y-auto px-5 sm:px-8 md:px-10',
                        stepFades.className
                      )
                )}
              >
                {currentStep.id === 'agent_surface' && (
                  <AgentSurfaceStep
                    agentSurface={flow.agentSurface}
                    onSelect={flow.setAgentSurface}
                    noChatAgentDetected={noChatAgentDetected}
                  />
                )}
                {currentStep.id === 'agent' && (
                  <AgentStep
                    agentSurface={flow.agentSurface}
                    onAgentSurfaceChange={flow.setAgentSurface}
                    chatAgents={flow.chatAgents}
                    chatDetected={flow.chatDetected}
                    nativeChatProviders={flow.settings?.nativeChatProviders}
                    selectedAgent={flow.selectedAgent}
                    onSelect={flow.setSelectedAgent}
                    detectedSet={flow.detectedSet}
                    isDetecting={flow.isDetectingAgents}
                    yoloPermissions={flow.yoloPermissions}
                    onYoloPermissionsChange={flow.setYoloPermissions}
                  />
                )}
                {currentStep.id === 'theme' && (
                  <ThemeStep
                    theme={flow.theme}
                    onThemeChange={flow.setTheme}
                    settings={flow.settings}
                    updateSettings={flow.updateSettings}
                    lookBaseline={flow.themeLookBaseline}
                    onLookBaselineChange={flow.setThemeLookBaseline}
                  />
                )}
                {currentStep.id === 'notifications' && (
                  <NotificationStep settings={flow.settings} updateSettings={flow.updateSettings} />
                )}
                {currentStep.id === 'integrations' && <IntegrationsStep />}
                {currentStep.id === 'windows_terminal' && (
                  <WindowsTerminalStep
                    settings={flow.settings}
                    updateSettings={flow.updateSettings}
                  />
                )}
              </div>

              <OnboardingFooter
                shouldShowSetUpLater={shouldShowSetUpLater}
                busyLabel={busyLabel}
                onSetUpLater={() => void flow.setUpLater()}
                stepIndex={stepIndex}
                onBack={flow.back}
                showPrimary
                primaryBusy={shouldShowFooterBusy}
                primaryLabel={footerPrimaryLabel}
                shortcutModifierLabel={continueShortcutModifierLabel}
                onPrimary={() => void flow.next()}
                className="px-5 sm:px-8 md:px-10"
              />
            </div>
          </div>
        </section>
        <OnboardingSkipConfirmationDialog
          open={skipConfirmOpen}
          onOpenChange={setSkipConfirmOpen}
          onSkip={confirmSkipOnboarding}
        />
      </div>
    </TooltipProvider>
  )
}
