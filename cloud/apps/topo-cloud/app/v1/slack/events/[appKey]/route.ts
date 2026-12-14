import { receiveSlackEvent, type AppKeyParams } from '../../../../../src/slack/slack-events'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = (request: Request, context: AppKeyParams) => receiveSlackEvent(request, context)
