import { app } from 'electron'
import { errorMessage } from '../../../shared/errors/error-message'
import type { UpdateStatus } from '../../../shared/updater/update-status-types'
import type { UpdateCheckRun } from '../checks/update-check-run'
import { withInstallFailureCause } from '../lifecycle/install-failure-message'
import type { AvailableUpdate } from '../lifecycle/available-update'
import type { UpdateDownloads } from '../lifecycle/update-downloads'
import type { UpdateStatusPublisher } from '../lifecycle/update-status-publisher'
import { releaseSessionsForInstaller } from '../lifecycle/updater-installer-session-release'
import type { UpdaterSettings } from '../lifecycle/updater-settings'
import {
  downloadUnsignedMacUpdate,
  isUnsignedMacSelfUpdateEnabled,
  launchUnsignedMacInstaller,
  type StagedUnsignedMacUpdate
} from '../mac-install/unsigned-mac-self-update'
import { recordUpdaterLifecycle } from '../updater-lifecycle-diagnostics'
import type { InstallHandoff } from './install-handoff'
import type { InstallPreparation } from './install-preparation'
import type { RequiredTeamRestart } from './required-team-restart'

/** Squirrel.Mac rejects ad-hoc signed updates, so interactive unsigned builds swap the bundle themselves. */
export class UnsignedMacInstall {
  private staged: StagedUnsignedMacUpdate | null = null

  constructor(
    private readonly updater: {
      settings: Pick<UpdaterSettings, 'installMode'>
      check: Pick<UpdateCheckRun, 'stop'>
      status: UpdateStatusPublisher
      handoff: InstallHandoff
      preparation: Pick<InstallPreparation, 'runBeforeQuitCleanup'>
      requiredRestart: Pick<RequiredTeamRestart, 'sendInstallFailure'>
    }
  ) {}

  get isActive(): boolean {
    return this.updater.settings.installMode === 'interactive' && isUnsignedMacSelfUpdateEnabled()
  }

  async download(version: string, publish: (status: UpdateStatus) => void): Promise<void> {
    this.staged = null
    try {
      this.staged = await downloadUnsignedMacUpdate(version, (percent) =>
        publish({ state: 'downloading', percent, version })
      )
      recordUpdaterLifecycle('unsigned_mac_update_staged', { version })
      publish({ state: 'downloaded', version })
    } catch (error) {
      this.updater.status.sendError(errorMessage(error))
    }
  }

  /** False unless this build swaps its own bundle; then it downloads here and owns the attempt. */
  takeDownload(
    version: string,
    available: Pick<AvailableUpdate, 'endDownload'>,
    downloads: Pick<UpdateDownloads, 'publishProgress' | 'invalidateActiveAttempt'>
  ): boolean {
    if (!this.isActive) {
      return false
    }
    this.updater.status.send({ state: 'downloading', percent: 0, version })
    void this.download(version, (progress) => {
      if (progress.state === 'downloaded') {
        available.endDownload()
      }
      downloads.publishProgress(progress)
    }).finally(() => {
      if (!this.staged) {
        downloads.invalidateActiveAttempt()
      }
      available.endDownload()
    })
    return true
  }

  /** True when an unsigned bundle staged for this version took over the install. */
  install(version: string | null): boolean {
    const staged = this.staged
    if (!staged || staged.version !== version) {
      return false
    }
    void this.launch(staged)
    return true
  }

  private async launch(staged: StagedUnsignedMacUpdate): Promise<void> {
    const { check, status, handoff, preparation, requiredRestart } = this.updater
    check.stop()
    handoff.begin()
    status.send({ state: 'downloaded', version: staged.version, installing: true }, { force: true })
    try {
      await preparation.runBeforeQuitCleanup()
      await launchUnsignedMacInstaller(staged)
      recordUpdaterLifecycle('unsigned_mac_update_install_launched', { version: staged.version })
      releaseSessionsForInstaller()
      handoff.commit()
      app.quit()
    } catch (error) {
      handoff.reset()
      status.notifyWindow('updater:quitAndInstallAborted')
      requiredRestart.sendInstallFailure({
        state: 'error',
        message: withInstallFailureCause(
          'Could not restart to install the update. Topo remains open.',
          error
        ),
        version: staged.version
      })
    }
  }
}
