import { jsonEndpoint } from '../../../../src/http/json-endpoint'
import { pollAccountDevices } from '../../../../src/account-devices/account-device-routes'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = jsonEndpoint((request) => pollAccountDevices(request))
