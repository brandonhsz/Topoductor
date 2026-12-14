import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

/** Values are checked against the desktop's own by pickMirrorValues; unknown keys are dropped there. */
export const DesktopMirrorPatch = lazyZodSchema(() => z.record(z.string().max(80), z.unknown()))

export const DesktopMirrorKeybindingSet = lazyZodSchema(() =>
  z.object({
    actionId: z.string().min(1).max(200),
    bindings: z.array(z.string().max(120)).max(16).nullable()
  })
)
