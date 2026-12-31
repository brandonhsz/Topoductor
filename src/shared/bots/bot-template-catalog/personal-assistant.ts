import type { BotTemplate } from '../create/bot-templates'

/** The phone's Madriguera mode finds its assistant by this template id. */
export const MADRIGUERA_TEMPLATE_ID = 'madriguera'

/** Schedule ids the phone turns on right after creating the assistant. */
export const MADRIGUERA_SCHEDULE_IDS = ['brief', 'check'] as const

export const BOT_TEMPLATES_PERSONAL_ASSISTANT: readonly BotTemplate[] = [
  {
    id: MADRIGUERA_TEMPLATE_ID,
    category: 'personal',
    name: 'Madriguera',
    line: 'Your personal assistant: a morning brief, and a message only when something needs you.',
    firstChat:
      'Asks what matters to you and when you don’t want to be disturbed, checks your inbox and calendar, and writes your first brief.',
    mascot: 'MO3',
    watches: 'Your inbox, your calendar and the apps you connect',
    does: 'Writes a morning brief, checks every two hours, drafts replies and asks before it sends, books or deletes anything.',
    reports: 'Here, every morning, and as soon as something needs you',
    connectors: ['google', 'composio'],
    schedules: [
      {
        id: 'brief',
        when: 'Every day at 7:30 AM',
        what: 'Morning brief',
        rrule: '30 7 * * *',
        prompt:
          'Write the morning brief with the personal-brief skill: today’s calendar, emails that need my owner, what is due soon, and anything you are waiting on. Turn each thing you could do for them into a needs-you item that asks first.'
      },
      {
        id: 'check',
        when: 'Every 2 hours, 9 AM to 9 PM',
        what: 'Check for what needs you',
        rrule: '0 9-21/2 * * *',
        prompt:
          'Check my owner’s inbox, calendar and connected apps since your last check, with the personal-brief skill’s triage. Raise only what is urgent as a needs-you item; keep the rest for tomorrow’s brief. If nothing is urgent, end without posting.'
      }
    ],
    events: [],
    skills: ['personal-brief', 'status-brief'],
    example: [
      'Good morning. 11:00 call with Ana; I drafted the agenda. The R2 invoice is due Friday.',
      'Needs your ok: reply to Ana confirming 11:00.'
    ]
  }
]
