// Which of the workspace's bots an ask is for: the one it names, or the asker's own.
import type { LinearAsk } from './linear-asks'
import type { LinearHostedBot } from './linear-bots'
import type { LinearUserLink } from './linear-user-links'

// What the first words of a request may name a bot by: "@Topo reviewer please…", "reviewer: …".
function handleNamedIn(text: string, handles: Set<string>): string | null {
  for (const word of text.split(/\s+/).slice(0, 4)) {
    const bare = word.replace(/^[@*_`[(]+|[\]*_`),.:;!?]+$/g, '').toLowerCase()
    if (handles.has(bare)) {
      return bare
    }
  }
  return null
}

type Choice =
  | { kind: 'bot'; hosted: LinearHostedBot }
  | { kind: 'none' }
  | { kind: 'ambiguous'; handles: string[] }

export function chooseBot(
  ask: LinearAsk,
  candidates: LinearHostedBot[],
  owners: Map<string, LinearUserLink>
): Choice {
  if (candidates.length === 0) {
    return { kind: 'none' }
  }
  const handles = new Set(candidates.flatMap(({ bot }) => (bot.handle ? [bot.handle] : [])))
  const isAskers = (hosted: LinearHostedBot) =>
    owners.get(hosted.userId)?.linearUserId === ask.asker.id
  const named = ask.handle?.toLowerCase() ?? handleNamedIn(ask.text, handles)
  if (named) {
    const withHandle = candidates.filter(({ bot }) => bot.handle === named)
    const pick =
      withHandle.find(isAskers) ??
      withHandle.find(({ workspace }) => workspace.members.includes(ask.asker.id)) ??
      withHandle[0]
    return pick ? { kind: 'bot', hosted: pick } : { kind: 'none' }
  }
  const byDefault = candidates.find(
    (hosted) => isAskers(hosted) && owners.get(hosted.userId)?.defaultBotId === hosted.bot.id
  )
  const own = candidates.filter(isAskers)
  const pick =
    byDefault ??
    (own.length === 1 ? own[0] : undefined) ??
    (candidates.length === 1 ? candidates[0] : undefined)
  return pick ? { kind: 'bot', hosted: pick } : { kind: 'ambiguous', handles: [...handles].sort() }
}
