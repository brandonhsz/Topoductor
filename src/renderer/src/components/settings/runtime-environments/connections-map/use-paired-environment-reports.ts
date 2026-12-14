import { useEffect, useState } from 'react'
import {
  HOST_PAIRED_ENVIRONMENTS_METHOD,
  HostPairedEnvironmentsResultSchema
} from '../../../../../../shared/remote-runtime/host-catalog/paired-environments-contract'
import type { PairedEnvironmentsReport } from './connections-map-graph'

const REPORT_TIMEOUT_MS = 5_000

type RuntimeCallResponse = Awaited<ReturnType<typeof window.api.runtimeEnvironments.call>>

/** Older servers answer method_not_found; anything else unanswered says nothing about their links. */
export function toPairedEnvironmentsReport(
  response: RuntimeCallResponse
): PairedEnvironmentsReport {
  if (!response.ok) {
    return response.error.code === 'method_not_found'
      ? { kind: 'unsupported' }
      : { kind: 'unavailable' }
  }
  const parsed = HostPairedEnvironmentsResultSchema.safeParse(response.result)
  return parsed.success
    ? { kind: 'reported', environments: parsed.data.environments }
    : { kind: 'unavailable' }
}

/** Asks each reachable server which servers it pairs with; read-only, one request per server. */
export function usePairedEnvironmentReports(
  reachableEnvironmentIds: readonly string[]
): Record<string, PairedEnvironmentsReport> {
  const [reports, setReports] = useState<Record<string, PairedEnvironmentsReport>>({})
  const key = [...reachableEnvironmentIds].sort().join('\n')

  useEffect(() => {
    if (!key) {
      return
    }
    let cancelled = false
    for (const environmentId of key.split('\n')) {
      void window.api.runtimeEnvironments
        .call({
          selector: environmentId,
          method: HOST_PAIRED_ENVIRONMENTS_METHOD,
          timeoutMs: REPORT_TIMEOUT_MS
        })
        .then(toPairedEnvironmentsReport)
        .catch((): PairedEnvironmentsReport => ({ kind: 'unavailable' }))
        .then((report) => {
          if (!cancelled) {
            setReports((current) => ({ ...current, [environmentId]: report }))
          }
        })
    }
    return () => {
      cancelled = true
    }
  }, [key])

  return reports
}
