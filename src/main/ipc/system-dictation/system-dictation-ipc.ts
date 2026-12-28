import type { WebContents } from 'electron'
import { z } from 'zod'
import { lazyZodSchema } from '#shared/schema/lazy-zod-schema'
import type { SystemDictationShortcutStatus } from '#shared/speech/dictation/system-dictation-types'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import { isFullTrustRendererSender } from '../renderer-requests/main-renderer-sender-trust'
import type { ControllerShortcut } from '../../speech/system-dictation/controller-shortcut'
import type { DictationHistory } from '../../speech/system-dictation/dictation-history'
import type { SystemDictation } from '../../speech/system-dictation/system-dictation'
import type { SystemDictationIpcChannel } from './system-dictation-ipc-channels'

const MAX_TYPED_LENGTH = 100_000
const MAX_PILL_PX = 640

const TypedText = lazyZodSchema(() => z.string().max(MAX_TYPED_LENGTH))
const Notice = lazyZodSchema(() => z.string().max(500))
const Action = lazyZodSchema(() => z.enum(['start', 'finish', 'cancel']))
const Progress = lazyZodSchema(() =>
  z.object({ phase: z.enum(['recording', 'finishing']), level: z.number() }).nullable()
)
const PillSize = lazyZodSchema(() =>
  z.object({
    width: z.number().int().min(1).max(MAX_PILL_PX),
    height: z.number().int().min(1).max(MAX_PILL_PX)
  })
)
const HistoryId = lazyZodSchema(() => z.string().max(100).nullable())
const Point = lazyZodSchema(() => z.object({ x: z.number().int(), y: z.number().int() }))

export function registerSystemDictationHandlers(
  {
    dictation,
    history,
    shortcut,
    controller
  }: {
    dictation: SystemDictation
    history: DictationHistory
    shortcut: { readonly status: SystemDictationShortcutStatus }
    controller: ControllerShortcut
  },
  ipc: IpcHandleRegistrar<SystemDictationIpcChannel>
): void {
  const requireTopo = (sender: WebContents): void => {
    if (!isFullTrustRendererSender(sender)) {
      throw new Error('Unauthorized system dictation sender')
    }
  }
  ipc.handle('systemDictation:getShortcutStatus', () => shortcut.status)
  ipc.handle('systemDictation:captureController', (event) => {
    requireTopo(event.sender)
    return controller.capture()
  })
  ipc.handle('systemDictation:cancelControllerCapture', (event): void => {
    requireTopo(event.sender)
    controller.cancelCapture()
  })
  ipc.handle('systemDictation:getHistory', (event) => {
    requireTopo(event.sender)
    return history.list()
  })
  ipc.handle('systemDictation:forgetHistory', (event, id: unknown) => {
    requireTopo(event.sender)
    return history.forget(HistoryId.parse(id))
  })
  ipc.handle('systemDictation:attach', (event): void => {
    requireTopo(event.sender)
    dictation.attach(event.sender)
  })
  ipc.handle('systemDictation:type', (event, text: unknown) => {
    requireTopo(event.sender)
    return dictation.type(event.sender, TypedText.parse(text))
  })
  ipc.handle('systemDictation:present', (event, value: unknown): void => {
    requireTopo(event.sender)
    dictation.present(event.sender, Progress.parse(value))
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
  ipc.handle('dictationOverlay:fit', (event, size: unknown): void => {
    if (dictation.overlay.owns(event.sender)) {
      dictation.overlay.fit(PillSize.parse(size))
    }
  })
  ipc.handle('dictationOverlay:drag', (event, grabbed: unknown): void => {
    if (dictation.overlay.owns(event.sender)) {
      dictation.overlay.drag(Point.parse(grabbed))
    }
  })
  ipc.handle('dictationOverlay:endDrag', (event): void => {
    if (dictation.overlay.owns(event.sender)) {
      dictation.overlay.endDrag()
    }
  })
  ipc.handle('dictationOverlay:openMenu', (event): void => {
    if (dictation.overlay.owns(event.sender)) {
      dictation.openMenu()
    }
  })
}
