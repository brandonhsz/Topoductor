import { useCallback } from 'react'
import { useRouteHandoff } from './route-handoff'

// The fork's Home keeps its own tab, so a request only brings Home back.
export function askHomeTab(_tab: string): void {}

/** Goes back to Home, on this tab. */
export function useOpenHomeTab(): (tab: string) => void {
  const router = useRouteHandoff()
  return useCallback(() => {
    router.dismissTo('/')
  }, [router])
}
