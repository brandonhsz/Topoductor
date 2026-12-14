// Read-only markdown copy of the brain (`<userData>/brain/pages/<scope>/<slug>.md`) for grep,
// Obsidian or a quick look. Rewritten from the store; editing a file changes nothing.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { BrainPage, BrainScope } from '../../shared/brain/brain-types'

const SAFE_SEGMENT = /[^A-Za-z0-9._-]+/g

function scopeDir(scope: BrainScope): string[] {
  const [kind, ...rest] = scope.split(':')
  const segments = rest.join(':').split('/').filter(Boolean)
  return [kind, ...segments].map((part) => part.replace(SAFE_SEGMENT, '_') || '_')
}

export function brainPageExportPath(dir: string, page: Pick<BrainPage, 'scope' | 'slug'>): string {
  return join(dir, ...scopeDir(page.scope), `${page.slug.replace(SAFE_SEGMENT, '_')}.md`)
}

const yamlString = (value: string): string => JSON.stringify(value)

export function brainPageMarkdown(page: BrainPage): string {
  const front = [
    '---',
    `id: ${page.id}`,
    `title: ${yamlString(page.title)}`,
    `scope: ${yamlString(page.scope)}`,
    `tags: [${page.tags.map(yamlString).join(', ')}]`,
    `sources: [${page.sources.map(yamlString).join(', ')}]`,
    `verified: ${page.verifiedAt === null ? 'never' : new Date(page.verifiedAt).toISOString()}`,
    `updated: ${new Date(page.updatedAt).toISOString()}`,
    '---'
  ]
  return `${front.join('\n')}\n\n# ${page.title}\n\n${page.body.trimEnd()}\n`
}

export class BrainMarkdownExport {
  constructor(private readonly dir: string) {}

  rebuild(pages: readonly BrainPage[]): void {
    rmSync(this.dir, { recursive: true, force: true })
    for (const page of pages) {
      this.write(page)
    }
  }

  /** Moves or removes the file of a page that changed. */
  update(before: BrainPage | null, after: BrainPage | null): void {
    if (
      before &&
      (!after || brainPageExportPath(this.dir, before) !== brainPageExportPath(this.dir, after))
    ) {
      rmSync(brainPageExportPath(this.dir, before), { force: true })
    }
    if (after) {
      this.write(after)
    }
  }

  private write(page: BrainPage): void {
    const path = brainPageExportPath(this.dir, page)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, brainPageMarkdown(page))
  }
}
