import { botTemplate } from '../../../src/shared/bots/create/bot-templates'
import { MADRIGUERA_TEMPLATE_ID } from '../../../src/shared/bots/bot-template-catalog/personal-assistant'
import type { Translate } from '../i18n/mobile-i18n'

/** The host names a template's schedules "<template name>: <what>", in English. */
export const MADRIGUERA_TEMPLATE_NAME_PREFIX = `${botTemplate(MADRIGUERA_TEMPLATE_ID)?.name ?? 'Madriguera'}: `

const DAY_MS = 24 * 60 * 60 * 1000

function dayOffset(at: number, now: number): number {
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  return Math.floor((at - start.getTime()) / DAY_MS)
}

/** "7:30", "mañana 7:30", "ayer 14:02", then a date. */
export function madrigueraWhen(at: number, t: Translate, intlLocale: string, now: number): string {
  const offset = dayOffset(at, now)
  if (offset < -1 || offset > 1) {
    return new Intl.DateTimeFormat(intlLocale, { month: 'short', day: 'numeric' }).format(at)
  }
  const time = new Intl.DateTimeFormat(intlLocale, { hour: 'numeric', minute: '2-digit' }).format(
    at
  )
  if (offset === 0) {
    return time
  }
  return offset === 1
    ? t('madriguera.when.tomorrow', 'tomorrow {{time}}', { time })
    : t('madriguera.when.yesterday', 'yesterday {{time}}', { time })
}

/** "Buenos días", "Buenas tardes" or "Buenas noches", by the phone's clock. */
export function madrigueraGreeting(t: Translate, now: number): string {
  const hour = new Date(now).getHours()
  if (hour >= 5 && hour < 12) {
    return t('madriguera.today.morning', 'Good morning')
  }
  return hour >= 12 && hour < 19
    ? t('madriguera.today.afternoon', 'Good afternoon')
    : t('madriguera.today.evening', 'Good evening')
}
