import type {
  ClaudeArtifactPublishEvent,
  ClaudeArtifactRenderMode,
  ClaudeArtifactSourceFile
} from './claude-artifacts'

export const CLAUDE_ARTIFACT_TOOL_NAME = 'Artifact'

const ARTIFACT_URL =
  /https:\/\/claude\.ai\/(?:code\/)?artifact\/([A-Za-z0-9][A-Za-z0-9-]{9,63})(?![A-Za-z0-9-])/u
const PUBLISH_HEAD =
  /^(?:Published [\s\S]+? at|Updated the Artifact at|Created a new Artifact at) (https:\/\/claude\.ai\/(?:code\/)?artifact\/[A-Za-z0-9-]+)/u
const VERSION_WITH_NUMBER = /\(Version (\d+), version id ([\w.-]+)\)/u
const VERSION_ONLY = /\(version ([\w.-]+)\)/u
const FROM_TYPE =
  /(?:from|comes from) the Artifact type (https:\/\/claude\.ai\/artifact\/[A-Za-z0-9-]+)/u

function isFieldRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function record(value: unknown): Record<string, unknown> | null {
  return isFieldRecord(value) ? value : null
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function outputText(output: unknown): string | null {
  if (typeof output === 'string') {
    return output
  }
  if (Array.isArray(output)) {
    const parts = output.flatMap((block) => {
      const fields = record(block)
      return fields?.type === 'text' && typeof fields.text === 'string' ? [fields.text] : []
    })
    return parts.length > 0 ? parts.join('\n') : null
  }
  return null
}

export function parseClaudeArtifactUrl(
  value: string
): { artifactUrl: string; artifactKey: string } | null {
  const match = ARTIFACT_URL.exec(value)
  if (!match || !isClaudeHostBoundary(value, match.index)) {
    return null
  }
  return { artifactUrl: match[0], artifactKey: match[1] }
}

// `https://claude.ai.evil.com/...` never matches the literal path, but a prefix like
// `xhttps://` must not either.
function isClaudeHostBoundary(value: string, index: number): boolean {
  return index === 0 || !/[A-Za-z0-9]/u.test(value[index - 1])
}

function isWindowsPath(path: string): boolean {
  return /^[A-Za-z]:[\\/]/u.test(path) || path.startsWith('\\\\')
}

function isAbsolutePath(path: string): boolean {
  return path.startsWith('/') || isWindowsPath(path)
}

function joinPath(root: string | null, relative: string): string {
  if (!root || isAbsolutePath(relative)) {
    return relative
  }
  const separator = isWindowsPath(root) ? '\\' : '/'
  const tail = separator === '\\' ? relative.replace(/\//gu, '\\') : relative
  return root.endsWith(separator) ? `${root}${tail}` : `${root}${separator}${tail}`
}

type FilesReading = { files: ClaudeArtifactSourceFile[]; copiedServerSide: boolean }

function readFiles(input: Record<string, unknown>, root: string | null): FilesReading {
  const reading: FilesReading = { files: [], copiedServerSide: false }
  const files = input.files
  if (Array.isArray(files)) {
    for (const entry of files) {
      const path = text(record(entry)?.path)
      if (path) {
        reading.files.push({ publishedPath: path, localPath: joinPath(root, path) })
      }
    }
    return reading
  }
  const map = record(files)
  if (!map) {
    return reading
  }
  for (const [publishedPath, source] of Object.entries(map)) {
    const sourceRecord = record(source)
    if (sourceRecord && 'artifact' in sourceRecord) {
      reading.copiedServerSide = true
      continue
    }
    const from = typeof source === 'string' ? text(source) : text(sourceRecord?.from)
    if (from) {
      reading.files.push({ publishedPath, localPath: joinPath(root, from) })
    }
  }
  return reading
}

function hasCapabilities(input: Record<string, unknown>): boolean {
  const capabilities = record(input.capabilities)
  return capabilities !== null && Object.keys(capabilities).length > 0
}

export function claudeArtifactRenderMode(input: unknown): ClaudeArtifactRenderMode {
  const fields = record(input)
  if (!fields) {
    return 'topo-copy'
  }
  const filePath = text(fields.file_path)
  return text(fields.type_url) ||
    hasCapabilities(fields) ||
    (filePath !== null && /\.md$/iu.test(filePath))
    ? 'claude-viewer'
    : 'topo-copy'
}

function isPublishCall(tool: string, input: Record<string, unknown>): boolean {
  const name = tool.split('__').at(-1)
  const action = input.action === undefined ? 'publish' : input.action
  return name === CLAUDE_ARTIFACT_TOOL_NAME && action === 'publish' && input.asset !== true
}

type ResultFacts = {
  url: { artifactUrl: string; artifactKey: string } | null
  versionId: string | null
  versionNumber: number | null
  title: string | null
  typeUrl: string | null
}

function structuredFacts(result: Record<string, unknown>): ResultFacts | null {
  const url = text(result.url)
  const parsed = url ? parseClaudeArtifactUrl(url) : null
  if (!parsed || parsed.artifactUrl !== url) {
    return null
  }
  const seq = result.seq
  return {
    url: parsed,
    versionId: text(result.version),
    versionNumber: typeof seq === 'number' && Number.isInteger(seq) && seq > 0 ? seq : null,
    title: text(result.title),
    typeUrl: text(record(result.type)?.url)
  }
}

function textFacts(value: string): ResultFacts | null {
  const head = PUBLISH_HEAD.exec(value.trimStart())
  const url = head ? parseClaudeArtifactUrl(head[1]) : null
  if (!url || url.artifactUrl !== head?.[1]) {
    return null
  }
  const numbered = VERSION_WITH_NUMBER.exec(value)
  const plain = numbered ? null : VERSION_ONLY.exec(value)
  return {
    url,
    versionId: numbered?.[2] ?? plain?.[1] ?? null,
    versionNumber: numbered ? Number(numbered[1]) : null,
    title: null,
    typeUrl: FROM_TYPE.exec(value)?.[1] ?? null
  }
}

export function parseClaudeArtifactPublish(
  tool: string,
  input: unknown,
  output: unknown
): ClaudeArtifactPublishEvent | null {
  const fields = record(input)
  if (!fields || !isPublishCall(tool, fields)) {
    return null
  }
  const structured = record(output)
  const resultText = outputText(output)
  const facts = structured
    ? structuredFacts(structured)
    : resultText !== null
      ? textFacts(resultText)
      : null
  if (!facts?.url) {
    return null
  }
  const typeUrl = text(fields.type_url) ?? facts.typeUrl
  const root = text(fields.root)
  const entry = text(fields.file_path)
  const { files, copiedServerSide } = readFiles(fields, root)
  const renderMode: ClaudeArtifactRenderMode =
    typeUrl || copiedServerSide || claudeArtifactRenderMode(fields) === 'claude-viewer'
      ? 'claude-viewer'
      : 'topo-copy'
  const sourceFiles =
    renderMode === 'claude-viewer'
      ? []
      : [
          ...(entry ? [{ publishedPath: 'index.html', localPath: joinPath(root, entry) }] : []),
          ...files.filter((file) => file.publishedPath !== 'index.html' || !entry)
        ]
  return {
    artifactUrl: facts.url.artifactUrl,
    artifactKey: facts.url.artifactKey,
    versionId: facts.versionId,
    versionNumber: facts.versionNumber,
    title: text(fields.title) ?? facts.title,
    typeUrl,
    renderMode,
    sourceFiles
  }
}
