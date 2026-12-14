import type { TopoVmRecipe } from '../../../shared/workspace-setup/topo-yaml-hook-types'
import type { PluginService } from '../plugin-service'

export async function getApprovedPluginVmRecipes(
  pluginService?: PluginService
): Promise<TopoVmRecipe[]> {
  if (!pluginService) {
    return []
  }
  await pluginService.whenReady()
  return pluginService.contentPacks.vmRecipes.list().map(({ recipe }) => recipe)
}
