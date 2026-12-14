// How many workers a bot may run at once on each computer, and what it hears when it's at that limit.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

/** The most a bot may be set to run at once on one computer. */
export const BOT_MAX_WORKERS_CEILING = 20

export const BotMaxWorkersSchema = lazyZodSchema(() =>
  z.number().int().min(1).max(BOT_MAX_WORKERS_CEILING)
)

/** A computer a bot's workers can run on: this one (`server` null) or a paired server by name. */
export type BotWorkerComputer = { server: string | null; running: number }

/** Null when the start fits; otherwise why not, and where the work could go instead. */
export function botWorkerLimitRefusal(
  max: number | undefined,
  target: string | null,
  computers: readonly BotWorkerComputer[]
): string | null {
  if (max === undefined) {
    return null
  }
  const here = computers.find((computer) => computer.server === target)?.running ?? 0
  if (here < max) {
    return null
  }
  const where = target === null ? 'this computer' : target
  const room = computers.filter(
    (computer) => computer.server !== null && computer.server !== target && computer.running < max
  )
  const elsewhere =
    room.length > 0
      ? ` Paired computers with room: ${room
          .map((computer) => `${computer.server} (${computer.running} of ${max})`)
          .join(', ')}. Work not tied to an item can start there with --on <name>.`
      : ''
  return `This bot already runs ${here} of its ${max} workers on ${where}. Wait for one to finish, or send follow-ups to a running worker.${elsewhere} No effects were applied.`
}
