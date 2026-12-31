import { RotateCw, School } from 'lucide-react'
import { showOnboardingFromRenderer } from '@/components/onboarding/show-onboarding-event'
import { translate } from '@/i18n/i18n'
import { restartTopoFromUi } from '@/lib/app-restart/restart-topo-from-ui'
import type { CmdJQuickAction } from './quick-actions'

export function getAppQuickActions(): CmdJQuickAction[] {
  return [
    {
      id: 'restart-topo',
      kind: 'action',
      title: translate(
        'auto.components.sidebar.SidebarSettingsHelpMenu.ad3d3ed7f1',
        'Restart Topo'
      ),
      description: '',
      icon: RotateCw,
      verbKeywords: ['restart topo', 'restart'],
      isAvailable: () => ({ available: true }),
      run: async () => {
        restartTopoFromUi(translate)
        return { status: 'ok' }
      }
    },
    {
      id: 'open-onboarding',
      kind: 'action',
      title: translate('auto.components.sidebar.SidebarSettingsHelpMenu.b7e4d2a19c', 'Onboarding'),
      description: '',
      icon: School,
      verbKeywords: ['onboarding', 'welcome', 'setup wizard'],
      isAvailable: () => ({ available: true }),
      run: async () => {
        await showOnboardingFromRenderer()
        return { status: 'ok' }
      }
    }
  ]
}
