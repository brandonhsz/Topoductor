// A Topo Cloud web session with a private folder: the person's name that picks its folder.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const PRIVATE_FOLDER_NAME_MAX = 48

/** The readable part of a folder's name for a person's name, or null when nothing usable is left.
 *  Names alike share a slug; the host adds the session's id so they never share a folder. */
export function privateFolderSlug(name: string): string | null {
  const trimmed = name.trim()
  if (trimmed.length === 0 || trimmed.length > PRIVATE_FOLDER_NAME_MAX) {
    return null
  }
  const slug = trimmed
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug.length > 0 ? slug : null
}

export const PrivateFolderName = lazyZodSchema(() =>
  z
    .string()
    .max(PRIVATE_FOLDER_NAME_MAX)
    .refine((name) => privateFolderSlug(name) !== null, 'invalid_private_folder_name')
)
