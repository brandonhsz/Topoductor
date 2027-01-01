import { useContext } from 'react'
import { SettingsControlsOffContext } from '@/components/bots/settings-view/BotSettingsRows'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import {
  BOT_ACTION_CHOICES,
  BOT_ACTION_KINDS,
  botActionChoice,
  heldBotActionCount,
  type BotActionChoice,
  type BotActionKind
} from '../../../../../shared/bots/bot-action-rules'
import type { BotUpdateParams } from '../../../../../shared/rpc-contract/bots-params'
import { SettingsRow, SettingsSubsectionHeader } from '../form-controls/SettingsFormControls'

/** Topo holds rules only where it sees the agent's tool calls: Claude Code's hooks. */
export function botActionRulesEnforced(agent: string): boolean {
  return agent === 'claude'
}

function kindText(kind: BotActionKind, t: Translate): { label: string; detail: string } {
  switch (kind) {
    case 'merge':
      return {
        label: t('settings.bots.actionRules.merge', 'Merge pull requests'),
        detail: t('settings.bots.actionRules.mergeDetail', 'gh pr merge, and merges through gh api')
      }
    case 'review':
      return {
        label: t('settings.bots.actionRules.review', 'Approve or request changes'),
        detail: t(
          'settings.bots.actionRules.reviewDetail',
          'gh pr review --approve or --request-changes'
        )
      }
    case 'close':
      return {
        label: t('settings.bots.actionRules.close', 'Close issues and pull requests'),
        detail: t('settings.bots.actionRules.closeDetail', 'gh issue close, gh pr close')
      }
    case 'forcePush':
      return {
        label: t('settings.bots.actionRules.forcePush', 'Force-push'),
        detail: t('settings.bots.actionRules.forcePushDetail', 'git push --force, -f or +branch')
      }
    case 'post':
      return {
        label: t('settings.bots.actionRules.post', 'Post messages and comments'),
        detail: t(
          'settings.bots.actionRules.postDetail',
          'Replies in Slack and other connectors, and comments on GitHub issues and pull requests'
        )
      }
    case 'send':
      return {
        label: t('settings.bots.actionRules.send', 'Send email and change the calendar'),
        detail: t(
          'settings.bots.actionRules.sendDetail',
          'topo gmail send, and creating, changing or answering calendar events'
        )
      }
  }
}

function choiceLabel(choice: BotActionChoice, t: Translate): string {
  return choice === 'allow'
    ? t('settings.bots.actionRules.allow', 'On its own')
    : choice === 'ask'
      ? t('settings.bots.actionRules.ask', 'Ask me first')
      : t('settings.bots.actionRules.never', 'Never')
}

function isChoice(value: string): value is BotActionChoice {
  return BOT_ACTION_CHOICES.some((choice) => choice === value)
}

/** The settings root's value: how many kinds wait for the owner or are off. */
export function botActionRulesValue(bot: Bot): string {
  const held = heldBotActionCount(bot.actionRules)
  return held === 0
    ? translate('settings.bots.actionRules.noneHeld', 'Not limited')
    : translate('settings.bots.actionRules.held', '{{count}} limited', { count: held })
}

/** Settings › Bots › Action rules: per kind of action, whether the bot goes ahead, asks, or never. */
export function BotActionRulesSection({
  bot,
  update
}: {
  bot: Bot
  update: (updates: BotUpdateParams['updates']) => Promise<Bot | null>
}): React.JSX.Element {
  const t = useTranslate()
  const controlsOff = useContext(SettingsControlsOffContext)
  const enforced = botActionRulesEnforced(bot.agent)
  return (
    <section className="space-y-4">
      <SettingsSubsectionHeader
        title={t('settings.bots.actionRules.title', 'Action rules')}
        description={t(
          'settings.bots.actionRules.description',
          'Topo checks each command {{name}} runs and stops the ones it recognizes. Ask me first waits for your approval, whatever its permission mode. A command built while it runs can still get past this check.',
          { name: bot.name }
        )}
      />
      {enforced ? null : (
        <p className="text-xs text-muted-foreground">
          {t(
            'settings.bots.actionRules.claudeOnly',
            'Only bots on Claude Code follow these rules. Switch its agent to Claude Code to use them.'
          )}
        </p>
      )}
      {BOT_ACTION_KINDS.map((kind) => {
        const text = kindText(kind, t)
        return (
          <SettingsRow
            key={kind}
            label={text.label}
            description={text.detail}
            control={
              <Select
                value={botActionChoice(bot.actionRules, kind)}
                disabled={controlsOff || !enforced}
                onValueChange={(value) => {
                  if (isChoice(value)) {
                    void update({ actionRules: { [kind]: value } })
                  }
                }}
              >
                <SelectTrigger size="sm" className="w-40 max-w-full" aria-label={text.label}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {BOT_ACTION_CHOICES.map((choice) => (
                    <SelectItem key={choice} value={choice}>
                      {choiceLabel(choice, t)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            }
          />
        )
      })}
    </section>
  )
}
