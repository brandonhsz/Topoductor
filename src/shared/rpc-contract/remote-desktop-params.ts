import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { REMOTE_DESKTOP_DEFAULT_VNC_PORT } from '../remote-desktop/remote-desktop-contract'

// VNC display :N listens on 5900+N; nothing else on loopback is reachable through this stream.
export const REMOTE_DESKTOP_MAX_VNC_PORT = REMOTE_DESKTOP_DEFAULT_VNC_PORT + 99

// One noVNC send flush; framebuffer bytes only ever flow host to client.
export const REMOTE_DESKTOP_MAX_WRITE_BASE64_CHARS = 1024 * 1024

export const RemoteDesktopStreamParams = lazyZodSchema(() =>
  z
    .object({
      port: z
        .number()
        .int()
        .min(REMOTE_DESKTOP_DEFAULT_VNC_PORT)
        .max(REMOTE_DESKTOP_MAX_VNC_PORT)
        .optional()
    })
    .optional()
)

export const RemoteDesktopWriteParams = lazyZodSchema(() =>
  z.object({
    subscriptionId: z.string().min(1, 'Missing required --subscription-id'),
    data: z.string().min(1).max(REMOTE_DESKTOP_MAX_WRITE_BASE64_CHARS)
  })
)

export const RemoteDesktopViewParams = lazyZodSchema(() =>
  z.object({
    subscriptionId: z.string().min(1, 'Missing required --subscription-id'),
    /** Index into the `ready` frame's `monitors`; null shows every monitor; omitted keeps it. */
    monitor: z.number().int().min(0).max(31).nullable().optional(),
    /** Largest frame the viewer wants, in device pixels; null sends full size; omitted keeps it. */
    fit: z
      .object({
        width: z.number().int().min(160).max(16384),
        height: z.number().int().min(160).max(16384)
      })
      .nullable()
      .optional()
  })
)

export const RemoteDesktopCloseParams = lazyZodSchema(() =>
  z.object({
    subscriptionId: z.string().min(1, 'Missing required --subscription-id')
  })
)

/** One host screen in the full desktop's pixel space. */
export type RemoteDesktopMonitor = {
  x: number
  y: number
  width: number
  height: number
  primary: boolean
}

/** Frames `remoteDesktop.stream` emits; `data` carries base64 RFB bytes. */
export type RemoteDesktopStreamEvent =
  | {
      type: 'ready'
      subscriptionId: string
      /** Present when Topo's own agent serves the screen; hosts with a system VNC server omit it. */
      credential?: { password: string }
      agentMode?: 'user' | 'system'
      /** The host's screens, left to right; absent or empty when there is only one. */
      monitors?: RemoteDesktopMonitor[]
    }
  | { type: 'data'; data: string }
  | { type: 'closed'; error?: { code: 'vnc_unreachable' | 'session_lost'; message: string } }
