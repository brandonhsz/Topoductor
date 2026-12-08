import { prepareHarnessCreation, resolveQuickCreationPrompt } from './harness-composer-start'
import { getHarnessComposerChoice } from './harness-composer-choice-store'

type LinkedWorkItem = Parameters<typeof resolveQuickCreationPrompt>[0]['linkedWorkItem']

/** A quick create's Harness kickoff (null without an agent) and its prompt for either launch route. */
export function prepareQuickHarnessPrompt(
  agent: unknown,
  prepared: { submitLinkedWorkItem: LinkedWorkItem; trimmedNote: string },
  workspaceName: string
) {
  const linkedWorkItem = agent === null ? null : prepared.submitLinkedWorkItem
  // A Harness flow replaces the linked-item draft: its kickoff carries the source and is sent at once.
  const harness =
    agent === null
      ? null
      : prepareHarnessCreation(getHarnessComposerChoice(), linkedWorkItem, workspaceName)
  const note = prepared.trimmedNote
  const promptFor = (structuredLaunch: boolean) =>
    resolveQuickCreationPrompt({ harness, structuredLaunch, linkedWorkItem, note })
  return { harness, promptFor }
}
