import type { AgentSessionModelCatalogResult } from '../agent-session-wire'
import type { StructuredAgentSessionOptionState } from './structured-agent-session-options'

/** What the latest listing says beyond its models: still listing, signed out, or naming the
 *  configured model. Unchanged facts keep the same state object. */
export function withCatalogListingFacts(
  state: StructuredAgentSessionOptionState,
  catalog: AgentSessionModelCatalogResult
): StructuredAgentSessionOptionState {
  const listingInProgress = catalog.listingInProgress === true
  const catalogSignedOut = catalog.unavailable?.reason === 'notSignedIn'
  const catalogNamesConfiguredModel =
    catalog.origin === 'unknown' || catalog.unavailable
      ? undefined
      : catalog.listingNamesConfiguredModel
  return Boolean(state.listingInProgress) === listingInProgress &&
    Boolean(state.catalogSignedOut) === catalogSignedOut &&
    state.catalogNamesConfiguredModel === catalogNamesConfiguredModel
    ? state
    : { ...state, listingInProgress, catalogSignedOut, catalogNamesConfiguredModel }
}
