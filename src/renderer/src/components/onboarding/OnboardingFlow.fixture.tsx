import { defineFixture } from '../../component-fixtures/component-fixture'
import { getDefaultOnboardingState } from '../../../../shared/onboarding/onboarding-defaults'
import OnboardingFlow from './OnboardingFlow'

const ghMissing = {
  preflightStatus: {
    git: { installed: true },
    gh: { installed: false, authenticated: false }
  },
  preflightStatusChecked: true,
  preflightStatusContextKey: 'host'
}

export const integrationsGhMissing = defineFixture({
  width: 1280,
  store: { ...ghMissing, refreshPreflightStatus: async () => {} },
  render: () => (
    <OnboardingFlow
      onboarding={{ ...getDefaultOnboardingState(), lastCompletedStep: 2 }}
      onOnboardingChange={() => {}}
    />
  )
})
