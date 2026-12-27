import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import { getRepoExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { wslSetVersion2Command } from '../../../../../../shared/remote-runtime/wsl-hosts/wsl-host-failure-copy'
import { WslBridgeOfflineIndicator } from '@/components/wsl-move/WslBridgeOfflineIndicator'
import {
  wslBridgeOfflineDrivePath,
  wslBridgeOfflineProjectRepoIds
} from '@/components/wsl-move/wsl-bridge-offline'
import { useWslMoveRefusesRepo } from '@/components/wsl-move/use-wsl-move-refuses-repo'
import { appStoreActions } from '@/store/actions'

/**
 * A repo header's offline bridge state: Move preselects this repo (a Windows drive seen through WSL
 * opens at its drive path instead), Remove removes it from Topo.
 */
export function RepoWslBridgeOfflineIndicator({
  repo,
  distro,
  drive
}: {
  repo: Repo
  distro: string
  drive: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const cannotMove = useWslMoveRefusesRepo(drive ? null : repo, distro)
  const drivePath = drive ? wslBridgeOfflineDrivePath(repo.path) : null
  const remove = (): void =>
    useAppStore.getState().openModal('confirm-remove-folder', {
      repoId: repo.id,
      displayName: repo.displayName,
      hostId: getRepoExecutionHostId(repo)
    })
  return (
    <WslBridgeOfflineIndicator
      distro={distro}
      cannotMove={cannotMove}
      drive={
        drive
          ? {
              drivePath,
              onConvert: () =>
                appStoreActions.openModal('wsl-drive-unc-convert', {
                  distro,
                  drivePath,
                  repoIds: wslBridgeOfflineProjectRepoIds(useAppStore.getState(), [repo.id]),
                  onRemove: remove
                })
            }
          : null
      }
      why={(step) =>
        step === 'drivePath'
          ? t(
              'wslMove.offline.driveWhy',
              'Topo no longer opens Windows-drive projects through WSL. Open this project at {{drivePath}} to keep using it, or remove it from Topo. Your files stay where they are.',
              { drivePath: drivePath ?? '' }
            )
          : step === 'noDrivePath'
            ? t(
                'wslMove.offline.driveNoPathWhy',
                'Topo no longer opens Windows-drive projects through WSL, and this one has no Windows drive path Topo can open. You can remove it from Topo. Your files stay where they are.'
              )
            : drive && step === 'none'
              ? t(
                  'wslMove.offline.drivePausedWhy',
                  'Topo no longer opens Windows-drive projects through WSL, and opening them at their drive path is paused for now. You can remove this project from Topo. Your files stay where they are.'
                )
              : step === 'convert'
                ? cannotMove
                  ? t(
                      'wslMove.offline.wsl1CannotMove',
                      '{{distro}} uses WSL 1, which can’t run a Topo host. Convert it with {{command}}, then open this menu again to see how to use this project on its host, or remove it from Topo.',
                      { distro, command: wslSetVersion2Command(distro) }
                    )
                  : t(
                      'wslMove.offline.wsl1',
                      '{{distro}} uses WSL 1, which can’t run a Topo host. Convert it with {{command}}, then move this project to its host, or remove it from Topo.',
                      { distro, command: wslSetVersion2Command(distro) }
                    )
                : step === 'restart'
                  ? t(
                      'wslMove.offline.restartWhy',
                      'WSL hosts are off. Restart Topo to open this project from Windows again, or remove it from Topo. Your files stay where they are.'
                    )
                  : step === 'none'
                    ? t(
                        'wslMove.offline.pausedWhy',
                        'Topo no longer opens WSL projects from Windows, and moves to WSL hosts are paused for now. You can remove this project from Topo. Your files stay where they are.'
                      )
                    : step === 'cannotMove'
                      ? t(
                          'wslMove.offline.cannotMoveWhy',
                          'Topo no longer opens WSL projects from Windows, and this one can’t move to the {{distro}} host as it is. See why and what you can do, or remove it from Topo. Your files stay where they are.',
                          { distro }
                        )
                      : t(
                          'wslMove.offline.why',
                          'Topo no longer opens WSL projects from Windows. Move this project to the {{distro}} host to keep using it, or remove it from Topo. Your files stay where they are.',
                          { distro }
                        )
      }
      only={() => ({ kind: 'repo', id: repo.id })}
      onRemove={remove}
    />
  )
}
