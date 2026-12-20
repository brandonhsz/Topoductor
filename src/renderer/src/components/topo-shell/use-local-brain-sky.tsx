import React, { useState } from 'react'
import { toast } from 'sonner'
import { BrainConstellationDialog } from '@/components/settings/brain/constellation/BrainConstellationDialog'
import {
  readBrainOverview,
  type BrainOverview
} from '@/components/settings/brain/brain-settings-rpc'

async function readLocalBrain(): Promise<BrainOverview | null> {
  try {
    return await readBrainOverview({ kind: 'local' })
  } catch (error) {
    toast.error(error instanceof Error ? error.message : String(error))
    return null
  }
}

export type LocalBrainSky = {
  /** The sky is showing. */
  open: boolean
  /** Reads this computer's second brain fresh and shows it. */
  show: () => void
  /** Render this next to the trigger; null while closed. */
  dialog: React.ReactNode
}

/** This computer's second brain as a night sky, shared by the rail button and the sidebar row. */
export function useLocalBrainSky(): LocalBrainSky {
  const [sky, setSky] = useState<BrainOverview | null>(null)
  return {
    open: sky !== null,
    show: () => void readLocalBrain().then(setSky),
    dialog: sky ? (
      <BrainConstellationDialog
        open
        onOpenChange={(open) => (open ? undefined : setSky(null))}
        pages={sky.pages}
        waiting={sky.inbox.length}
      />
    ) : null
  }
}
