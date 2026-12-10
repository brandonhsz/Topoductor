import type { AppKeyParams } from '../../../../../src/slack/slack-events'
import { receiveSlackInteraction } from '../../../../../src/slack/slack-prompt-cards'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = (request: Request, context: AppKeyParams) =>
  receiveSlackInteraction(request, context)
