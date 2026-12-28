import { createRoot, type Root } from 'react-dom/client'
import { ignoreAnimationIterationEvents } from './ignore-animation-iteration-events'

type RendererRootHotData = {
  topoRendererRoot?: Root
}

export function getOrCreateRendererRoot(
  container: HTMLElement,
  hotData?: RendererRootHotData
): Root {
  const existingRoot = hotData?.topoRendererRoot
  if (existingRoot) {
    return existingRoot
  }
  ignoreAnimationIterationEvents()
  const root = createRoot(container)
  if (hotData) {
    hotData.topoRendererRoot = root
  }
  return root
}
