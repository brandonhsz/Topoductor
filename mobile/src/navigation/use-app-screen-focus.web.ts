import { useSyncExternalStore } from 'react'
import { readPageComputers } from '../mobile-web-shell/bridge/app-page/page-computers'

const never = (): (() => void) => () => {}

/** Whether this app screen is the one in view, from its first render. */
export function useAppScreenFocused(): boolean {
  const computers = readPageComputers()
  return useSyncExternalStore(computers?.onFacts ?? never, () => computers?.facts().focused ?? true)
}
