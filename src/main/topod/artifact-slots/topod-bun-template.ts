import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { NodeRuntimeTarget } from '../../../shared/node-runtime/node-runtime-pin'
import { TOPOD_TEMPLATE_MANIFEST_FILENAME } from '../../../shared/remote-runtime/topod-distribution/topod-artifacts'
import { TopodTemplateManifestSchema, resolveManifestTarget } from './topod-template-manifest'

/** A Bun build of this app's servers, offered beside the bundled Node one; no released app carries it yet. */
export async function readTopodBunTemplate(
  target: NodeRuntimeTarget
): Promise<{ templateDir: string; bunVersion: string } | null> {
  const templateDir = process.env.TOPO_TOPOD_BUN_TEMPLATE_PATH
  if (!templateDir) {
    return null
  }
  const manifest = TopodTemplateManifestSchema.parse(
    JSON.parse(await readFile(join(templateDir, TOPOD_TEMPLATE_MANIFEST_FILENAME), 'utf8'))
  )
  const { bunVersion } = manifest
  return bunVersion && Object.hasOwn(manifest.targets, resolveManifestTarget(manifest, target))
    ? { templateDir, bunVersion }
    : null
}
