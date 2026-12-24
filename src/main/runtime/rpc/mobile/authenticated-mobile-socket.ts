import type { WebSocket } from 'ws'
import type { RuntimeCapability } from '../../../../shared/remote-runtime/protocol/protocol-version'
import type { E2EEAuthenticatedDevice } from '../server/mobile-e2ee-authenticated-device'
import { declaresLinkedThreadReadOnly } from '../callers/rpc-caller-scope'
import type { E2EEChannel } from './e2ee/e2ee-channel'
import type {
  AuthenticatedMobileSocket,
  MobileSocketTransportMetadata
} from './mobile-socket-transport'

export function authenticatedMobileSocket(
  ws: WebSocket,
  connectionId: string,
  device: E2EEAuthenticatedDevice,
  readyChannel: E2EEChannel,
  transport: MobileSocketTransportMetadata
): AuthenticatedMobileSocket {
  return {
    ws,
    connectionId,
    device,
    transcriptHashB64: readyChannel.transcriptHashB64,
    // Read/write capabilities through the connection-owned channel; getter-only updates throw and strand capable phones.
    capabilitySource: readyChannel.capabilitySource,
    get clientCapabilities() {
      return readyChannel.capabilitySource.current
    },
    set clientCapabilities(next: readonly RuntimeCapability[]) {
      readyChannel.capabilitySource.replace(next)
    },
    readOnly: declaresLinkedThreadReadOnly(readyChannel.capabilitySource.current),
    transport
  }
}
