import { translate } from '@/i18n/i18n'
import type { CustomPet } from '../../../../shared/pets/pet-types'
import {
  CLAUDE_PET_ID,
  DEFAULT_PET_ID,
  GOPHER_PET_ID,
  GREMLIN_PET_ID,
  OPENCODE_PET_ID,
  TOPO_PET_ID,
  isBundledPetId,
  type BundledPetId
} from '@/store/slices/ui/pet-model-ids'
import { BUNDLED_PET_SPRITES } from './pet-model-sprites'
import { BUNDLED_PET_URLS } from './pet-model-urls'

export {
  CLAUDE_PET_ID,
  DEFAULT_PET_ID,
  GOPHER_PET_ID,
  GREMLIN_PET_ID,
  OPENCODE_PET_ID,
  TOPO_PET_ID,
  isBundledPetId,
  type BundledPetId
}

export type BundledPet = {
  id: BundledPetId
  label: string
  url: string
  /** Codex-layout sheet; absent means `url` is a self-animating image. */
  sprite?: NonNullable<CustomPet['sprite']>
}

export const BUNDLED_PETS: readonly BundledPet[] = [
  {
    id: TOPO_PET_ID,
    get label() {
      return translate('auto.components.pet.pet.models.7d658dd64d', 'Topo')
    },
    url: BUNDLED_PET_URLS[TOPO_PET_ID],
    sprite: BUNDLED_PET_SPRITES[TOPO_PET_ID]
  },
  {
    id: CLAUDE_PET_ID,
    get label() {
      return translate('auto.components.pet.pet.models.2528586aa7', 'Claudino')
    },
    url: BUNDLED_PET_URLS[CLAUDE_PET_ID]
  },
  {
    id: OPENCODE_PET_ID,
    get label() {
      return translate('auto.components.pet.pet.models.a84d5677ff', 'OpenCode')
    },
    url: BUNDLED_PET_URLS[OPENCODE_PET_ID]
  },
  {
    id: GREMLIN_PET_ID,
    get label() {
      return translate('auto.components.pet.pet.models.7433516faf', 'Gremlin')
    },
    url: BUNDLED_PET_URLS[GREMLIN_PET_ID]
  },
  {
    // Go gopher by Renée French, CC BY 4.0; see resources/licenses/go-gopher.
    id: GOPHER_PET_ID,
    get label() {
      return translate('auto.components.pet.pet.models.837db59019', 'Gopher')
    },
    url: BUNDLED_PET_URLS[GOPHER_PET_ID],
    sprite: BUNDLED_PET_SPRITES[GOPHER_PET_ID]
  }
] as const

export const BUNDLED_PET: BundledPet = BUNDLED_PETS[0]

export function findBundledPet(id: string | undefined): BundledPet | undefined {
  return BUNDLED_PETS.find((s) => s.id === id)
}
