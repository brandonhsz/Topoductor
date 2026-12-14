import { useCallback, useEffect, useState } from 'react'
import { Check, Loader2, X } from 'lucide-react'
import { toast } from 'sonner'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import type {
  DeviceApprovalDecisionErrorCode,
  DeviceApprovalRequest
} from '../../../../../../shared/remote-runtime/pairing/device-approval-contract'
import { Button } from '../../../ui/button'
import { SettingsSwitchRow } from '../../form-controls/SettingsFormControls'

const APPROVALS_POLL_MS = 3_000

function decisionFailureText(code: DeviceApprovalDecisionErrorCode, t: Translate): string {
  switch (code) {
    case 'approval_expired':
      return t(
        'auto.components.settings.DeviceApprovalsSection.expired',
        'That request expired. The device needs a new pairing link.'
      )
    case 'approval_denied':
      return t(
        'auto.components.settings.DeviceApprovalsSection.alreadyDenied',
        'That device was already denied.'
      )
    case 'approval_not_found':
      return t(
        'auto.components.settings.DeviceApprovalsSection.notFound',
        'That request is no longer waiting.'
      )
  }
}

function minutesLeft(expiresAt: number, now: number): number {
  return Math.max(1, Math.ceil((expiresAt - now) / 60_000))
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback
}

// Module-level so the component stays free of try/finally, which React Compiler cannot lower.
async function saveApprovalPolicy(
  requireApproval: boolean,
  t: Translate
): Promise<{ requireApproval: boolean } | null> {
  try {
    return await window.api.mobile.setDeviceApprovalPolicy({ requireApproval })
  } catch (error) {
    toast.error(
      errorText(
        error,
        t(
          'auto.components.settings.DeviceApprovalsSection.policyFailed',
          'Could not change the approval setting.'
        )
      )
    )
    return null
  }
}

async function recordApprovalDecision(
  request: DeviceApprovalRequest,
  decision: 'approve' | 'deny',
  t: Translate
): Promise<void> {
  try {
    const outcome = await window.api.mobile.decideDeviceApproval({
      code: request.approvalCode,
      decision
    })
    if (!outcome.ok) {
      toast.error(decisionFailureText(outcome.code, t))
      return
    }
    toast.success(
      decision === 'approve'
        ? t('auto.components.settings.DeviceApprovalsSection.approved', 'Approved {{name}}.', {
            name: outcome.name
          })
        : t('auto.components.settings.DeviceApprovalsSection.denied', 'Denied {{name}}.', {
            name: outcome.name
          })
    )
  } catch (error) {
    toast.error(
      errorText(
        error,
        t(
          'auto.components.settings.DeviceApprovalsSection.decisionFailed',
          'Could not record the decision.'
        )
      )
    )
  }
}

/** Host-side "require approval for new devices" switch and the requests waiting on it. */
export function DeviceApprovalsSection({ className }: { className?: string }): React.JSX.Element {
  const t = useTranslate()
  const mountedRef = useMountedRef()
  const [requireApproval, setRequireApproval] = useState<boolean | null>(null)
  const [savingPolicy, setSavingPolicy] = useState(false)
  const [requests, setRequests] = useState<DeviceApprovalRequest[]>([])
  const [decidingCode, setDecidingCode] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())

  const loadRequests = useCallback(async () => {
    try {
      const result = await window.api.mobile.listDeviceApprovals()
      if (mountedRef.current) {
        setRequests(result.requests)
        setNow(Date.now())
      }
    } catch {
      // The next poll retries; the list is advisory until someone acts on it.
    }
  }, [mountedRef])

  useEffect(() => {
    void window.api.mobile
      .getDeviceApprovalPolicy()
      .then((policy) => {
        if (mountedRef.current) {
          setRequireApproval(policy.requireApproval)
        }
      })
      .catch(() => undefined)
  }, [mountedRef])

  // Requests can outlive a switch turned off, so keep listing while any remain.
  const polling = requireApproval === true || requests.length > 0
  useEffect(() => {
    void loadRequests()
    if (!polling) {
      return
    }
    return installWindowVisibilityInterval({
      run: () => void loadRequests(),
      intervalMs: APPROVALS_POLL_MS,
      slowWhileUnfocused: true
    })
  }, [loadRequests, polling])

  const togglePolicy = async (): Promise<void> => {
    if (requireApproval === null) {
      return
    }
    setSavingPolicy(true)
    const saved = await saveApprovalPolicy(!requireApproval, t)
    if (mountedRef.current) {
      if (saved) {
        setRequireApproval(saved.requireApproval)
      }
      setSavingPolicy(false)
    }
  }

  const decide = async (
    request: DeviceApprovalRequest,
    decision: 'approve' | 'deny'
  ): Promise<void> => {
    setDecidingCode(request.approvalCode)
    await recordApprovalDecision(request, decision, t)
    if (mountedRef.current) {
      setDecidingCode(null)
    }
    await loadRequests()
  }

  return (
    <div className={className}>
      <SettingsSwitchRow
        label={t(
          'auto.components.settings.DeviceApprovalsSection.requireApproval',
          'Require approval for new devices'
        )}
        description={t(
          'auto.components.settings.DeviceApprovalsSection.requireApprovalHelp',
          'A device that redeems a pairing link gets no access until you approve it here. It shows a code you can check. Devices already paired keep their access.'
        )}
        checked={requireApproval === true}
        disabled={requireApproval === null || savingPolicy}
        onChange={() => void togglePolicy()}
      />
      {requests.length > 0 ? (
        <div className="mt-2 space-y-2">
          <h3 className="text-sm font-medium">
            {t('auto.components.settings.DeviceApprovalsSection.waiting', 'Waiting for approval')}
          </h3>
          {requests.map((request) => {
            const deciding = decidingCode === request.approvalCode
            return (
              <div
                key={request.deviceId}
                className="flex min-w-0 items-center justify-between gap-3 rounded-lg border border-border/60 px-3 py-2"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="font-mono text-sm font-semibold tracking-wider">
                    {request.approvalCode}
                  </div>
                  <div className="truncate text-xs text-muted-foreground">
                    {request.scope === 'mobile'
                      ? t(
                          'auto.components.settings.DeviceApprovalsSection.phoneRequest',
                          'Phone · {{name}} · expires in {{minutes}} min',
                          { name: request.name, minutes: minutesLeft(request.expiresAt, now) }
                        )
                      : t(
                          'auto.components.settings.DeviceApprovalsSection.clientRequest',
                          'Topo client · {{name}} · expires in {{minutes}} min',
                          { name: request.name, minutes: minutesLeft(request.expiresAt, now) }
                        )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    disabled={decidingCode !== null}
                    onClick={() => void decide(request, 'deny')}
                    aria-label={t(
                      'auto.components.settings.DeviceApprovalsSection.denyLabel',
                      'Deny {{code}}',
                      { code: request.approvalCode }
                    )}
                  >
                    <X />
                    {t('auto.components.settings.DeviceApprovalsSection.deny', 'Deny')}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    disabled={decidingCode !== null}
                    onClick={() => void decide(request, 'approve')}
                    aria-label={t(
                      'auto.components.settings.DeviceApprovalsSection.approveLabel',
                      'Approve {{code}}',
                      { code: request.approvalCode }
                    )}
                  >
                    {deciding ? <Loader2 className="animate-spin" /> : <Check />}
                    {t('auto.components.settings.DeviceApprovalsSection.approve', 'Approve')}
                  </Button>
                </div>
              </div>
            )
          })}
          <p className="text-xs text-muted-foreground">
            {t(
              'auto.components.settings.DeviceApprovalsSection.checkCode',
              'Approve only when the code matches the one the waiting device shows.'
            )}
          </p>
        </div>
      ) : null}
    </div>
  )
}
