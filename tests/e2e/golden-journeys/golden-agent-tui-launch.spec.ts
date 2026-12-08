import { test } from '../desktop/electron-fixtures/topo-app'
import { expect } from '@stablyai/playwright-test'
import {
  configureGoldenStubAgent,
  getGoldenStubAgentLaunchEnv,
  launchGoldenStubAgentFromNewTab
} from './golden-stub-agent'
import {
  ensureTerminalVisible,
  waitForActiveWorktree,
  waitForSessionReady
} from '../desktop/renderer-probes/store'
import { focusActiveTerminalInput } from '../terminal/input/terminal'
import { getTerminalContent } from '../terminal/layout/terminal-pane-identity'

test.use({ launchEnv: getGoldenStubAgentLaunchEnv() })

test('launches an agent TUI with a live multiline composer', async ({ topoPage }) => {
  await waitForSessionReady(topoPage)
  await waitForActiveWorktree(topoPage)
  await ensureTerminalVisible(topoPage)
  await configureGoldenStubAgent(topoPage)
  await launchGoldenStubAgentFromNewTab(topoPage)

  const activeTab = topoPage.locator('[data-testid="sortable-tab"][data-active="true"]')
  await expect(activeTab).toHaveAttribute('data-tab-title', /Codex|Golden Stub Agent/i)

  await focusActiveTerminalInput(topoPage)
  await topoPage.keyboard.type('hello from e2e')
  await topoPage.keyboard.press('Shift+Enter')
  await topoPage.keyboard.type('second line')

  await expect
    .poll(() => getTerminalContent(topoPage), { timeout: 10_000 })
    .toContain('> hello from e2e\r\n  second line')
  expect(await getTerminalContent(topoPage)).not.toContain('GOLDEN_STUB_AGENT_SUBMITTED')
})
