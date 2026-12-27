import type { WebContents } from 'electron'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import type { SystemDictationShortcutStatus } from '../../../shared/speech/dictation/system-dictation-types'
import type { IpcHandleRegistrar } from '../../ipc/lazy-ipc-handle-group'
import { isFullTrustRendererSender } from '../../ipc/renderer-requests/main-renderer-sender-trust'
import type { SystemDictation } from './system-dictation'
import type { SystemDictationIpcChannel } from './system-dictation-ipc-channels'

const MAX_TYPED_LENGTH = 100_000

const TypedText = lazyZodSchema(() => z.string().max(MAX_TYPED_LENGTH))
const Notice = lazyZodSchema(() => z.object({ text: z.string().max(500), dark: z.boolean() }))
const Action = lazyZodSchema(() => z.enum(['finish', 'cancel']))
const Presentation = lazyZodSchema(() =>
  z
    .object({
      phase: z.enum(['recording', 'finishing']),
      words: z.string().max(MAX_TYPED_LENGTH),
      status: z.string().max(500),
      level: z.number(),
      dark: z.boolean(),
      finishLabel: z.string().max(200),
      cancelLabel: z.string().max(200)
    })
    .nullable()
)

export function registerSystemDictationHandlers(
  dictation: SystemDictation,
  getShortcutStatus: () => SystemDictationShortcutStatus,
  ipc: IpcHandleRegistrar<SystemDictationIpcChannel>
): void {
  const requireTopo = (sender: WebContents): void => {
    if (!isFullTrustRendererSender(sender)) {
      throw new Error('Unauthorized system dictation sender')
    }
  }
  ipc.handle('systemDictation:getShortcutStatus', () => getShortcutStatus())
  ipc.handle('systemDictation:type', (event, text: unknown) => {
    requireTopo(event.sender)
    return dictation.type(event.sender, TypedText.parse(text))
  })
  ipc.handle('systemDictation:present', (event, value: unknown): void => {
    requireTopo(event.sender)
    dictation.present(event.sender, Presentation.parse(value))
  })
  ipc.handle('systemDictation:notice', (event, value: unknown): void => {
    requireTopo(event.sender)
    dictation.showNotice(Notice.parse(value))
  })
  ipc.handle('dictationOverlay:getState', (event) =>
    dictation.overlay.owns(event.sender) ? dictation.overlay.state : null
  )
  ipc.handle('dictationOverlay:act', (event, action: unknown): void => {
    if (dictation.overlay.owns(event.sender)) {
      dictation.act(Action.parse(action))
    }
  })
}
