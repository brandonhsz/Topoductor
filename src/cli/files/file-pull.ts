import { randomUUID } from 'node:crypto'
import { link, open, rename, rm, stat } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import type { RuntimeFileReadChunkResult } from '../../shared/file-content/runtime-file-read'
import { getOptionalStringFlag, getRequiredStringFlag } from '../arguments/flags'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { localSuccess } from '../output/local-success'
import type { RuntimeClient } from '../runtime/client'
import { RuntimeClientError } from '../runtime/connection/types'
import { resolveFilePath } from './file-open-path'
import { getFileWorktreeSelector } from './file-worktree-selector'

const PULL_CHUNK_BYTES = 384 * 1024

async function assertFreeTarget(target: string, force: boolean): Promise<void> {
  const existing = await stat(target).catch(() => null)
  if (existing?.isDirectory()) {
    throw new RuntimeClientError('invalid_argument', `${target} is a folder; name a file in --out.`)
  }
  if (existing && !force) {
    throw targetExists(target)
  }
}

function targetExists(target: string): RuntimeClientError {
  return new RuntimeClientError('file_exists', `${target} already exists.`, {
    nextSteps: ['Pass --out with another path, or --force to replace it.']
  })
}

/** A hard link refuses a name taken since the check, where a rename would replace it. */
async function placeNewFile(partial: string, target: string): Promise<void> {
  try {
    await link(partial, target)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
      throw targetExists(target)
    }
    // exFAT and some network drives have no hard links.
    await rename(partial, target)
  }
}

async function copyRemoteFile(
  client: RuntimeClient,
  source: { worktree: string; relativePath: string },
  partial: string
): Promise<number> {
  const file = await open(partial, 'wx')
  try {
    let offset = 0
    let stamp: string | undefined
    for (;;) {
      const page = (
        await client.call<RuntimeFileReadChunkResult>('files.readChunk', {
          ...source,
          offset,
          length: PULL_CHUNK_BYTES
        })
      ).result
      const pageStamp = `${page.size}:${page.mtime}`
      if (stamp !== undefined && stamp !== pageStamp) {
        throw new RuntimeClientError(
          'file_changed',
          `${source.relativePath} changed while it was copied; run the command again once it is finished.`
        )
      }
      stamp = pageStamp
      await file.appendFile(Buffer.from(page.contentBase64, 'base64'))
      offset += page.bytesRead
      if (page.eof || page.bytesRead === 0) {
        return offset
      }
    }
  } finally {
    await file.close()
  }
}

export const FILE_PULL_HANDLERS: Record<string, CommandHandler> = {
  'file pull': async (ctx) => {
    const path = getRequiredStringFlag(ctx.flags, 'path')
    const force = ctx.flags.get('force') === true
    const worktree = await getFileWorktreeSelector(ctx)
    const relativePath = await resolveFilePath(ctx, worktree, path)
    const target = resolve(
      ctx.cwd,
      getOptionalStringFlag(ctx.flags, 'out') ?? basename(relativePath.replaceAll('\\', '/'))
    )
    await assertFreeTarget(target, force)
    const partial = `${target}.${randomUUID()}.part`
    try {
      const bytes = await copyRemoteFile(ctx.client, { worktree, relativePath }, partial)
      await (force ? rename(partial, target) : placeNewFile(partial, target))
      printResult(
        localSuccess({ path: target, bytes }),
        ctx.json,
        (result) => `Saved ${result.path} (${result.bytes} bytes).`
      )
    } finally {
      await rm(partial, { force: true })
    }
  }
}
