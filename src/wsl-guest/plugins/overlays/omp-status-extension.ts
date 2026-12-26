import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { errorMessage } from '../../../shared/errors/error-message'

export function writeRelayOmpStatusExtension(homeDir: string, source: string): string | null {
  const directory = join(homeDir, '.topo-relay', 'omp-managed-status-extension')
  try {
    mkdirSync(directory, { recursive: true })
    const path = join(directory, 'topo-agent-status.ts')
    try {
      if (!readFileSync(path, 'utf8').includes('@topo-managed-pi-extension')) {
        return null
      }
    } catch {
      // A missing file is safe to create.
    }
    writeFileSync(path, source)
    return path
  } catch (err) {
    process.stderr.write(
      `[plugin-overlay] failed to write OMP managed status extension: ${errorMessage(err)}\n`
    )
    return null
  }
}
