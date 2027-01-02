import {
  CONTINUE_OPENING,
  NEXT_MESSAGE_OPENING
} from '#shared/agent-session/conversation-context/agent-session-continuation-source-title'

/** How the text Topo puts ahead of a person's words can open. */
const TOPO_CONTEXT_OPENINGS = [
  '[Topo: ',
  '[Topo rules update: ',
  '[Topo sent this ',
  '[Your MEMORY.md changed outside this chat',
  '[Your memory/ topic files changed outside this chat',
  '[Your SOUL.md was updated;',
  '[The skills from your linked projects',
  '[You have no skills from linked projects now',
  '<topo_context>',
  '<topo-first-run>',
  CONTINUE_OPENING,
  NEXT_MESSAGE_OPENING
]

const CLIPPED_ELLIPSIS = /(?:\u2026|\.{3})$/
const MIN_CLIPPED_OPENING_LENGTH = 32

/** Some agents title a chat with the start of its first prompt, which is Topo's context when any rode ahead. */
export function isTopoContextTitle(title: string): boolean {
  const clipped = title.replace(CLIPPED_ELLIPSIS, '').trimEnd()
  return TOPO_CONTEXT_OPENINGS.some(
    (opening) =>
      title.startsWith(opening) ||
      (clipped.length >= MIN_CLIPPED_OPENING_LENGTH && opening.startsWith(clipped))
  )
}
