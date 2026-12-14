import { create } from 'zustand'
import type { VersionReleaseNotes } from '../../../../shared/release-notes/release-notes-types'

type ReleaseNotesDialogState = {
  /** Newest first; the dialog is open while this is non-empty. */
  notes: VersionReleaseNotes[]
  open: (notes: VersionReleaseNotes[]) => void
  close: () => void
}

/** Own store, not activeModal: it opens at launch, before any other modal is in play. */
export const useReleaseNotesDialogStore = create<ReleaseNotesDialogState>((set) => ({
  notes: [],
  open: (notes) => set({ notes }),
  close: () => set({ notes: [] })
}))
