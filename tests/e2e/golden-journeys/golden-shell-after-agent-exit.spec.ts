import { test } from '../desktop/electron-fixtures/topo-app'
import { expect } from '@stablyai/playwright-test'
import {
  configureGoldenStubAgent,
  getGoldenStubAgentLaunchEnv,
  GOLDEN_STUB_EXIT_MARKER,
  launchGoldenStubAgentFromNewTab
} from './golden-stub-agent'
import {
  ensureTerminalVisible,
  waitForActiveWorktree,
  waitForSessionReady
} from '../desktop/renderer-probes/store'
import { waitForRestoredTerminalInputReady } from '../terminal/readiness/restored-terminal-input-readiness'
import { focusActiveTerminalInput, waitForActivePanePtyId } from '../terminal/input/terminal'
import { waitForTerminalOutput } from '../terminal/layout/terminal-pane-operations'
import { createTerminalTabFromMenu } from '../terminal/layout/terminal-tab-menu'

test.use({ launchEnv: getGoldenStubAgentLaunchEnv() })

// Split the marker so terminal input echo cannot impersonate successful shell execution.
function buildSplitMarkerEcho(prefix: string, suffix: string): { command: string; marker: string } {
  const command =
    process.platform === 'win32'
      ? `Write-Output ('${prefix}' + '${suffix}')`
      : `echo "${prefix}""${suffix}"`
  return { command, marker: `${prefix}${suffix}` }
}

test('opens a clean live shell after an agent exits', async ({ electronApp, topoPage }) => {
  if (process.platform === 'linux' && process.env.TOPO_BACKGROUND_LAUNCH === '1') {
    // Hidden Linux windows can stop producing the frames Playwright needs for click stability.
    const window = await electronApp.browserWindow(topoPage)
    await window.evaluate((win) => win.webContents.setBackgroundThrottling(false))
  }
  await waitForSessionReady(topoPage)
  await waitForActiveWorktree(topoPage)
  await ensureTerminalVisible(topoPage)
  await configureGoldenStubAgent(topoPage)
  await launchGoldenStubAgentFromNewTab(topoPage)

  await topoPage.keyboard.type('exit')
  await topoPage.keyboard.press('Enter')
  await waitForTerminalOutput(topoPage, GOLDEN_STUB_EXIT_MARKER, 15_000)

  const tabsBeforeShell = await topoPage.locator('[data-testid="sortable-tab"]').count()
  await createTerminalTabFromMenu(topoPage)
  await expect(topoPage.locator('[data-testid="sortable-tab"]')).toHaveCount(tabsBeforeShell + 1)
  const shellPtyId = await waitForActivePanePtyId(topoPage)
  // A bound pane can precede transport readiness; wait or marker keystrokes may be dropped.
  expect(await waitForRestoredTerminalInputReady(topoPage, shellPtyId)).toBe(true)

  const afterAgent = buildSplitMarkerEcho('after-', 'agent')
  await focusActiveTerminalInput(topoPage)
  await topoPage.keyboard.type(afterAgent.command)
  await topoPage.keyboard.press('Enter')
  await waitForTerminalOutput(topoPage, afterAgent.marker, 15_000)

  const afterShiftEnter = buildSplitMarkerEcho('after-shift-', 'enter')
  await topoPage.keyboard.press('Shift+Enter')
  await topoPage.keyboard.type(afterShiftEnter.command)
  await topoPage.keyboard.press('Enter')
  await waitForTerminalOutput(topoPage, afterShiftEnter.marker, 15_000)
  await expect(topoPage.locator('[data-testid="sortable-tab"]')).toHaveCount(tabsBeforeShell + 1)
})
