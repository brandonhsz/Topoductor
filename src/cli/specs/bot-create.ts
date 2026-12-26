import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const BOT_CREATE_COMMAND_SPEC: CommandSpec = {
  path: ['bot', 'create'],
  summary:
    'Create a bot on this Topo or a server; from a bot’s chat, --offer proposes one to your owner instead',
  usage:
    'topo bot create --name <name> --purpose <one sentence> [--template <id>] [--agent <agent>] [--watches <text>] [--does <text>] [--reports <text>] [--project <id>] [--environment <server>] [--json]\ntopo bot create --offer --name <name> --purpose <one sentence> [--on <saved Topo server>] [--template <id>] [--agent <agent>] [--model <id>] [--effort <level>] [--watches <text>] [--does <text>] [--reports <text>] [--worktree <selector>]... [--json]',
  allowedFlags: [
    ...GLOBAL_FLAGS,
    'name',
    'offer',
    'on',
    'purpose',
    'template',
    'agent',
    'model',
    'effort',
    'watches',
    'does',
    'reports',
    'worktree',
    'project'
  ],
  repeatableFlags: ['worktree'],
  booleanFlags: ['offer'],
  notes: [
    'Without --offer the bot is created at once, on the Topo the command reaches: this computer, or the saved Topo server --environment names. It speaks first in its Home Chat. A bot’s own chat or run is refused: it proposes with --offer.',
    "--offer: run it from a bot's chat when your owner asks for a new bot, or work fits no bot `topo bot list` shows. Nothing is created until they press Create bot (or Edit it first).",
    '--on (with --offer) names the saved Topo server where the bot would live. Omit it to propose a bot on this chat’s computer. --environment still selects the runtime receiving the command. A remote offer requires remote creation support to accept and cannot include --worktree.',
    '--purpose becomes the first line of its SOUL.md, written before its first turn; it starts by reading and reporting only. --template takes a built-in template id (pr-review, release, support…; a wrong id lists them all) and fills --name, --purpose, --watches, --does and --reports when you leave them out.',
    "--worktree (with --offer) takes id:<id> or name:<workspace name>, as `topo worktree ps` shows them; the new bot's first turn takes each over. Repeat it for several. Prefer the id: a name found only on a paired server is refused if another one shares it or cannot be read.",
    '--agent: the agent the new bot runs on (claude, codex…; a wrong id lists them all). Default: the host’s default for a new bot; with --offer, the agent you run on, and your owner can change it on the card.',
    '--model and --effort (with --offer) propose a model id and reasoning effort for that agent.',
    '--project binds the bot to a Project id on that Topo; without it the bot is a standalone folder bot.'
  ],
  examples: [
    'topo bot create --name Ranger --purpose "Triage new relay issues every morning" --agent claude',
    'topo bot create --template pr-review --environment Topoductor'
  ]
}
