import { useAppStore } from '@/store/index'

export function openCloudAccountsSettings(): void {
  const state = useAppStore.getState()
  state.openSettingsTarget({ pane: 'cloud-accounts', repoId: null })
  state.openSettingsPage()
}

export function openProjectCloudAccountsSettings(repoId: string): void {
  const state = useAppStore.getState()
  state.openSettingsTarget({ pane: 'repo', repoId, sectionId: 'project-cloud-accounts' })
  state.openSettingsPage()
}
