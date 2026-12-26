import claudeUrl from '../../../../../resources/claude.webp?url'
import opencodeUrl from '../../../../../resources/opencode.webp?url'
import gremlinUrl from '../../../../../resources/gremlin.webp?url'
import gopherUrl from '../../../../../resources/gopher.webp?url'
import topoUrl from '../../../../../resources/topo.webp?url'
import {
  CLAUDE_PET_ID,
  DEFAULT_PET_ID,
  GOPHER_PET_ID,
  GREMLIN_PET_ID,
  OPENCODE_PET_ID,
  TOPO_PET_ID,
  type BundledPetId
} from '@/store/slices/ui/pet-model-ids'

// Kept apart from the translated labels so the pet's own window loads no language catalog.
export const BUNDLED_PET_URLS: Readonly<Record<BundledPetId, string>> = {
  [TOPO_PET_ID]: topoUrl,
  [CLAUDE_PET_ID]: claudeUrl,
  [OPENCODE_PET_ID]: opencodeUrl,
  [GREMLIN_PET_ID]: gremlinUrl,
  [GOPHER_PET_ID]: gopherUrl
}

export function bundledPetUrl(petId: string): string {
  return new Map(Object.entries(BUNDLED_PET_URLS)).get(petId) ?? BUNDLED_PET_URLS[DEFAULT_PET_ID]
}
