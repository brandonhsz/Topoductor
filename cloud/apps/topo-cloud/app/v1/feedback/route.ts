import { submitFeedback } from '../../../src/feedback/feedback-submissions'
import { jsonEndpoint } from '../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = jsonEndpoint((request) => submitFeedback(request))
