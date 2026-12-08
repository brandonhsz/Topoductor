import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  structuredAgentSessionPaneKey,
  structuredAgentSessionTabId
} from '../../../shared/agent-session/view/structured-agent-session-projection'
import { ClaudeArtifactCapture, claudeArtifactSurfaceForPane } from './claude-artifact-capture'
import {
  ClaudeArtifactCaptureQueue,
  type ClaudeArtifactCaptureStoreClient
} from './claude-artifact-capture-queue'
import { ClaudeArtifactIndexStore } from './claude-artifact-index-store'

const KEY = '5BLZHbn4X7qqgDZVKeZrDi'
const URL = `https://claude.ai/artifact/${KEY}`
const OWNER = { paneKey: 'tab-1:0', worktreeId: 'repo::/w', hookEventName: 'PostToolUse' }

let root: string
let work: string

function post(
  input: Record<string, unknown>,
  response: unknown,
  extra: Record<string, unknown> = {}
) {
  return {
    paneKey: OWNER.paneKey,
    worktreeId: OWNER.worktreeId,
    payload: JSON.stringify({
      hook_event_name: 'PostToolUse',
      tool_name: 'Artifact',
      tool_input: input,
      tool_response: response,
      session_id: 'claude-session-1',
      cwd: work,
      ...extra
    })
  }
}

function published(version: number, id: string): string {
  return `Published page.html at ${URL} (Version ${version}, version id ${id})`
}

async function setup(options: { maxVersionBytes?: number } = {}) {
  const index = new ClaudeArtifactIndexStore({ userDataPath: root })
  const client = {
    putFile: vi.fn<ClaudeArtifactCaptureStoreClient['putFile']>(async () => ({
      ok: true,
      value: undefined
    })),
    inherit: vi.fn<ClaudeArtifactCaptureStoreClient['inherit']>(async () => ({
      ok: true,
      value: []
    })),
    deleteVersion: vi.fn(async () => ({ ok: true as const, value: undefined })),
    deleteArtifact: vi.fn(async () => ({ ok: true as const, value: undefined }))
  }
  let capture: ClaudeArtifactCapture | null = null
  const queue = new ClaudeArtifactCaptureQueue({
    directory: join(root, 'claude-artifacts'),
    client,
    onSnapshot: (job, snapshot) => void capture?.applySnapshot(job, snapshot),
    setTimer: () => () => {}
  })
  await queue.start()
  capture = new ClaudeArtifactCapture({
    index,
    queue,
    resolveProfileId: () => 'profile-1',
    now: () => new Date('2026-12-07T10:00:00.000Z'),
    ...options
  })
  return { index, queue, client, capture }
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'claude-artifact-capture-'))
  work = join(root, 'work')
  mkdirSync(work, { recursive: true })
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('ClaudeArtifactCapture', () => {
  it('copies a published page right away and uploads it in the background', async () => {
    writeFileSync(join(work, 'page.html'), '<h1>hi</h1>')
    const { index, queue, client, capture } = await setup()

    await capture.capturePostToolUse(
      'claude',
      post({ file_path: 'page.html', title: 'Hi' }, published(1, 'v-1')),
      OWNER
    )
    const pending = await index.get('profile-1', KEY)
    expect(pending).toMatchObject({
      id: KEY,
      title: 'Hi',
      renderMode: 'topo-copy',
      origin: {
        surface: 'terminal',
        worktreeId: 'repo::/w',
        paneKey: 'tab-1:0',
        agentSessionId: 'claude-session-1'
      },
      versions: [{ versionId: 'v-1', versionNumber: 1, snapshot: { status: 'pending' } }]
    })
    // The source may vanish right after the hook; the staged copy must not care.
    rmSync(join(work, 'page.html'))

    await queue.runDue()

    expect(client.putFile).toHaveBeenCalledWith(
      KEY,
      'v-1',
      'index.html',
      expect.any(Uint8Array),
      'text/html; charset=utf-8'
    )
    expect((await index.get('profile-1', KEY))?.versions[0]?.snapshot).toEqual({
      status: 'captured',
      entryPath: 'index.html',
      files: [{ path: 'index.html', contentType: 'text/html; charset=utf-8', byteSize: 11 }]
    })
    expect(index.changes(0).changes.map((change) => change.kind)).toEqual([
      'created',
      'snapshot-updated'
    ])
  })

  it('inherits files a republish leaves out from the previous version', async () => {
    writeFileSync(join(work, 'page.html'), '<h1>hi</h1>')
    writeFileSync(join(work, 'app.css'), 'a{}')
    const { queue, client, capture, index } = await setup()
    await capture.capturePostToolUse(
      'claude',
      post({ file_path: 'page.html', files: { 'app.css': 'app.css' } }, published(1, 'v-1')),
      OWNER
    )
    await queue.runDue()
    await capture.capturePostToolUse(
      'claude',
      post({ url: URL, file_path: 'page.html' }, published(2, 'v-2')),
      OWNER
    )
    await queue.runDue()

    expect(client.inherit).toHaveBeenCalledWith(KEY, 'v-2', 'v-1')
    expect(
      (await index.get('profile-1', KEY))?.versions.map((version) => version.versionId)
    ).toEqual(['v-2', 'v-1'])
    expect(index.changes(0).changes.map((change) => change.kind)).toContain('version-added')
  })

  it('records source-gone when the entry file is missing or a symlink', async () => {
    symlinkSync(join(root, 'secret.txt'), join(work, 'link.html'))
    writeFileSync(join(root, 'secret.txt'), 'secret')
    const { capture, index, client } = await setup()

    await capture.capturePostToolUse(
      'claude',
      post({ file_path: 'link.html' }, published(1, 'v-1')),
      OWNER
    )
    expect((await index.get('profile-1', KEY))?.versions[0]?.snapshot).toEqual({
      status: 'missing',
      reason: 'source-gone'
    })
    await capture.capturePostToolUse(
      'claude',
      post({ url: URL, file_path: join(work, 'gone.html') }, published(2, 'v-2')),
      OWNER
    )
    expect((await index.get('profile-1', KEY))?.versions[0]?.snapshot).toEqual({
      status: 'missing',
      reason: 'source-gone'
    })
    expect(client.putFile).not.toHaveBeenCalled()
  })

  it('records too-large past the per-version cap without uploading', async () => {
    writeFileSync(join(work, 'page.html'), 'x'.repeat(64))
    const { capture, index, queue } = await setup({ maxVersionBytes: 10 })

    await capture.capturePostToolUse(
      'claude',
      post({ file_path: 'page.html' }, published(1, 'v-1')),
      OWNER
    )
    expect((await index.get('profile-1', KEY))?.versions[0]?.snapshot).toEqual({
      status: 'missing',
      reason: 'too-large'
    })
    expect(queue.pendingJobCount()).toBe(0)
  })

  it('never reads files for claude-viewer artifacts and marks them not-applicable', async () => {
    const { capture, index, queue } = await setup()
    const chatPane = structuredAgentSessionPaneKey(structuredAgentSessionTabId('chat-1'), 'chat-1')

    await capture.capturePostToolUse(
      'claude',
      post(
        { type_url: 'https://claude.ai/artifact/QKN21svewxgyPb6SYRqWnd', title: 'Deck' },
        { url: URL, version: 'v-1', seq: 1 }
      ),
      { ...OWNER, paneKey: chatPane }
    )

    expect(await index.get('profile-1', KEY)).toMatchObject({
      renderMode: 'claude-viewer',
      origin: { surface: 'chat', paneKey: chatPane },
      versions: [{ snapshot: { status: 'not-applicable' } }]
    })
    expect(queue.pendingJobCount()).toBe(0)
  })

  it('ignores other agents, pre-tool events, other tools and duplicate hooks', async () => {
    writeFileSync(join(work, 'page.html'), '<h1>hi</h1>')
    const { capture, index } = await setup()
    const body = post({ file_path: 'page.html' }, published(1, 'v-1'))

    await capture.capturePostToolUse('codex', body, OWNER)
    await capture.capturePostToolUse('claude', body, { ...OWNER, hookEventName: 'PreToolUse' })
    await capture.capturePostToolUse(
      'claude',
      post({ command: 'ls' }, 'ok', { tool_name: 'Bash' }),
      OWNER
    )
    expect(await index.get('profile-1', KEY)).toBeNull()

    await capture.capturePostToolUse('claude', body, OWNER)
    await capture.capturePostToolUse('claude', body, OWNER)
    expect((await index.get('profile-1', KEY))?.versions).toHaveLength(1)
    expect(index.changes(0).changes).toHaveLength(1)
  })

  it('deletes copies of versions the cap drops', async () => {
    writeFileSync(join(work, 'page.html'), '<h1>hi</h1>')
    const { capture, queue, client } = await setup()
    for (let version = 1; version <= 21; version += 1) {
      await capture.capturePostToolUse(
        'claude',
        post({ url: URL, file_path: 'page.html' }, published(version, `v-${version}`)),
        OWNER
      )
    }
    await queue.runDue()

    expect(client.deleteVersion).toHaveBeenCalledWith(KEY, 'v-1')
  })
})

describe('ClaudeArtifactCapture from structured chat sessions', () => {
  it('captures a chat publish and ignores the PTY hook of the same version', async () => {
    writeFileSync(join(work, 'page.html'), '<h1>hi</h1>')
    const { capture, index, queue } = await setup()
    const chatOrigin = {
      surface: 'chat' as const,
      worktreeId: 'repo::/w',
      paneKey: 'structured-agent-session-chat-1:pane',
      agentSessionId: 'chat-1'
    }

    await capture.captureToolCall({
      tool: 'Artifact',
      input: { file_path: 'page.html' },
      output: published(1, 'v-1'),
      cwd: work,
      origin: chatOrigin
    })
    await capture.capturePostToolUse(
      'claude',
      post({ file_path: 'page.html' }, published(1, 'v-1')),
      OWNER
    )

    const stored = await index.get('profile-1', KEY)
    expect(stored?.origin).toEqual(chatOrigin)
    expect(stored?.versions).toHaveLength(1)
    expect(index.changes(0).changes.map((change) => change.kind)).toEqual(['created'])
    expect(queue.pendingJobCount()).toBe(1)
  })
})

describe('claudeArtifactSurfaceForPane', () => {
  it('names structured chat panes chat and PTY panes terminal', () => {
    expect(
      claudeArtifactSurfaceForPane(
        structuredAgentSessionPaneKey(structuredAgentSessionTabId('s-1'), 's-1')
      )
    ).toBe('chat')
    expect(claudeArtifactSurfaceForPane('tab-1:0')).toBe('terminal')
  })
})

describe('staged copy', () => {
  it('keeps staged bytes identical to the source', async () => {
    writeFileSync(join(work, 'page.html'), 'bytes')
    const { capture, client, queue } = await setup()
    await capture.capturePostToolUse(
      'claude',
      post({ file_path: 'page.html' }, published(1, 'v-1')),
      OWNER
    )
    await queue.runDue()
    const sent = client.putFile.mock.calls[0]?.[3] ?? new Uint8Array()
    expect(Buffer.from(sent).toString()).toBe('bytes')
    expect(readFileSync(join(work, 'page.html'), 'utf8')).toBe('bytes')
  })
})
