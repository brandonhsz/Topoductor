import type { CustomPet, SpriteAnimation } from '../../../../shared/pets/pet-types'
import {
  CODEX_PET_ANIMATIONS,
  CODEX_PET_DEFAULT_ANIMATION,
  CODEX_PET_DEFAULT_COLUMNS,
  CODEX_PET_DEFAULT_FPS,
  CODEX_PET_FRAME
} from '../../../../shared/pets/codex-pet-sprite-defaults'
import { GOPHER_PET_ID, TOPO_PET_ID, type BundledPetId } from '../../store/slices/ui/pet-model-ids'

type PetSprite = NonNullable<CustomPet['sprite']>

const CODEX_SHEET_ROWS = 9

function codexLayoutSheet(animations: Record<string, SpriteAnimation>): PetSprite {
  return {
    frameWidth: CODEX_PET_FRAME.width,
    frameHeight: CODEX_PET_FRAME.height,
    columns: CODEX_PET_DEFAULT_COLUMNS,
    rows: CODEX_SHEET_ROWS,
    sheetWidth: CODEX_PET_FRAME.width * CODEX_PET_DEFAULT_COLUMNS,
    sheetHeight: CODEX_PET_FRAME.height * CODEX_SHEET_ROWS,
    fps: CODEX_PET_DEFAULT_FPS,
    defaultAnimation: CODEX_PET_DEFAULT_ANIMATION,
    animations
  }
}

// The working row is an 8-frame dance held evenly instead of Codex's 6-frame run.
const GOPHER_ANIMATIONS: Record<string, SpriteAnimation> = {
  ...CODEX_PET_ANIMATIONS,
  running: { row: 7, frames: 8, frameDurationsMs: Array.from({ length: 8 }, () => 175) }
}

/** Codex-layout sheets of bundled pets; a pet absent here is a self-animating image. */
export const BUNDLED_PET_SPRITES: Readonly<Partial<Record<BundledPetId, PetSprite>>> = {
  [TOPO_PET_ID]: codexLayoutSheet(CODEX_PET_ANIMATIONS),
  [GOPHER_PET_ID]: codexLayoutSheet(GOPHER_ANIMATIONS)
}

export function bundledPetSprite(petId: string): PetSprite | null {
  return new Map<string, PetSprite>(Object.entries(BUNDLED_PET_SPRITES)).get(petId) ?? null
}
