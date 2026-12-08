import { useState, type MutableRefObject } from 'react'
import { toast } from 'sonner'
import type { RuntimeAccessGrant } from '../../../../../../shared/remote-runtime/host-catalog/runtime-access-grants'
import type { RuntimeAccessMode } from '../../../../../../shared/remote-runtime/pairing/runtime-access-mode'
import { useTranslate } from '@/i18n/use-translate'

type GrantAccessChange = {
  grant: RuntimeAccessGrant
  access: RuntimeAccessMode
  mountedRef: MutableRefObject<boolean>
  reloadGrants: () => Promise<void>
  failure: () => string
  setChangingAccessGrantId: (deviceId: string | null) => void
}

async function applyGrantAccessChange(change: GrantAccessChange): Promise<void> {
  const { grant, access, mountedRef, reloadGrants, failure, setChangingAccessGrantId } = change
  setChangingAccessGrantId(grant.deviceId)
  try {
    const result = await window.api.mobile.setRuntimeAccess({ deviceId: grant.deviceId, access })
    if (!result.updated && mountedRef.current) {
      toast.error(failure())
    }
    await reloadGrants()
  } catch (error) {
    if (mountedRef.current) {
      toast.error(error instanceof Error ? error.message : failure())
    }
  } finally {
    if (mountedRef.current) {
      setChangingAccessGrantId(null)
    }
  }
}

/** Changes an existing link's access; the host applies it to that link's next request. */
export function useRuntimeAccessGrantMode(
  mountedRef: MutableRefObject<boolean>,
  reloadGrants: () => Promise<void>
): {
  changingAccessGrantId: string | null
  changeGrantAccess: (grant: RuntimeAccessGrant, access: RuntimeAccessMode) => Promise<void>
} {
  const t = useTranslate()
  const [changingAccessGrantId, setChangingAccessGrantId] = useState<string | null>(null)
  const failure = (): string =>
    t(
      'auto.components.settings.RuntimePairingUrlGenerator.accessChangeFailed',
      'Could not change this link’s access.'
    )

  const changeGrantAccess = (grant: RuntimeAccessGrant, access: RuntimeAccessMode): Promise<void> =>
    applyGrantAccessChange({
      grant,
      access,
      mountedRef,
      reloadGrants,
      failure,
      setChangingAccessGrantId
    })
  return { changingAccessGrantId, changeGrantAccess }
}
