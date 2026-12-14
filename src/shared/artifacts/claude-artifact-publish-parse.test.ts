import { describe, expect, it } from 'vitest'
import {
  claudeArtifactRenderMode,
  parseClaudeArtifactPublish,
  parseClaudeArtifactUrl
} from './claude-artifact-publish-parse'

const SCRATCH = '/private/tmp/claude-501/proj/session/scratchpad'

// Result texts as Claude Code's Artifact tool returns them (trimmed after the parts we read).
const PAGE_CREATED = `Published ${SCRATCH}/address-book.html at https://claude.ai/artifact/5BLZHbn4X7qqgDZVKeZrDi (Version 1, version id 1796338204-6dcf) Icon: "map".\n\nLive subscription: none`
const PAGE_UPDATED = `Published ${SCRATCH}/address-book.html at https://claude.ai/artifact/5BLZHbn4X7qqgDZVKeZrDi (Version 2, version id 1796338503-b497)\n\nLive subscription: none`
const PAGE_STRUCTURED = {
  url: 'https://claude.ai/artifact/5BLZHbn4X7qqgDZVKeZrDi',
  path: `${SCRATCH}/address-book.html`,
  title: 'Libreta de direcciones',
  updated: true,
  seq: 2,
  version: '1796338503-b497'
}
const TYPE_CREATED = `Created a new Artifact at https://claude.ai/artifact/FPwQRzviTAZHuQHWBJ7tvR (version 1796669995-d6da) from the Artifact type https://claude.ai/artifact/QKN21svewxgyPb6SYRqWnd (release 1796668801-41d8). File names below are names chosen by the type's publisher`
const TYPE_STRUCTURED = {
  created_from_type: true,
  url: 'https://claude.ai/artifact/FPwQRzviTAZHuQHWBJ7tvR',
  version: '1796669995-d6da',
  owned: true,
  title: 'Hidden worktrees como children',
  type: { url: 'https://claude.ai/artifact/QKN21svewxgyPb6SYRqWnd', release: '1796668801-41d8' }
}
const TYPE_DATA_UPDATED = `Updated the Artifact at https://claude.ai/artifact/FPwQRzviTAZHuQHWBJ7tvR (Version 9, version id 1796679333-747b) with ${SCRATCH}/hw/project/Main.dc.html (served at "project/Main.dc.html") and any \`files\` listed; own files not sent this time were kept. Its page comes from the Artifact type https://claude.ai/artifact/QKN21svewxgyPb6SYRqWnd (release 1796678934-8c48) and can't be changed here.`
const CODE_URL = 'https://claude.ai/code/artifact/21d60b68-38de-4497-9c0b-7e1b200ad555'

describe('parseClaudeArtifactPublish', () => {
  it('reads a first page publish from its result text', () => {
    const event = parseClaudeArtifactPublish(
      'Artifact',
      { file_path: `${SCRATCH}/address-book.html`, title: 'Libreta de direcciones', icon: 'map' },
      PAGE_CREATED
    )
    expect(event).toEqual({
      artifactUrl: 'https://claude.ai/artifact/5BLZHbn4X7qqgDZVKeZrDi',
      artifactKey: '5BLZHbn4X7qqgDZVKeZrDi',
      versionId: '1796338204-6dcf',
      versionNumber: 1,
      title: 'Libreta de direcciones',
      typeUrl: null,
      renderMode: 'topo-copy',
      sourceFiles: [{ publishedPath: 'index.html', localPath: `${SCRATCH}/address-book.html` }]
    })
  })

  it('reads a republish the same way, keeping the artifact key', () => {
    const event = parseClaudeArtifactPublish(
      'Artifact',
      {
        url: 'https://claude.ai/artifact/5BLZHbn4X7qqgDZVKeZrDi',
        file_path: `${SCRATCH}/address-book.html`
      },
      PAGE_UPDATED
    )
    expect(event?.artifactKey).toBe('5BLZHbn4X7qqgDZVKeZrDi')
    expect(event?.versionNumber).toBe(2)
    expect(event?.versionId).toBe('1796338503-b497')
  })

  it('reads text wrapped in content blocks', () => {
    const event = parseClaudeArtifactPublish(
      'Artifact',
      { file_path: `${SCRATCH}/address-book.html` },
      [{ type: 'text', text: PAGE_UPDATED }]
    )
    expect(event?.versionId).toBe('1796338503-b497')
  })

  it('reads Claude structured tool results', () => {
    const event = parseClaudeArtifactPublish(
      'Artifact',
      { file_path: `${SCRATCH}/address-book.html` },
      PAGE_STRUCTURED
    )
    expect(event).toMatchObject({
      artifactKey: '5BLZHbn4X7qqgDZVKeZrDi',
      versionId: '1796338503-b497',
      versionNumber: 2,
      title: 'Libreta de direcciones',
      renderMode: 'topo-copy'
    })
  })

  it('treats an artifact created from a type as claude-viewer with no files', () => {
    const input = {
      type_url: 'https://claude.ai/artifact/QKN21svewxgyPb6SYRqWnd',
      title: 'Hidden worktrees como children',
      auto_open: 'after_first_write'
    }
    for (const output of [TYPE_CREATED, TYPE_STRUCTURED]) {
      expect(parseClaudeArtifactPublish('Artifact', input, output)).toEqual({
        artifactUrl: 'https://claude.ai/artifact/FPwQRzviTAZHuQHWBJ7tvR',
        artifactKey: 'FPwQRzviTAZHuQHWBJ7tvR',
        versionId: '1796669995-d6da',
        versionNumber: null,
        title: 'Hidden worktrees como children',
        typeUrl: 'https://claude.ai/artifact/QKN21svewxgyPb6SYRqWnd',
        renderMode: 'claude-viewer',
        sourceFiles: []
      })
    }
  })

  it('treats a data update of a typed artifact as claude-viewer', () => {
    const event = parseClaudeArtifactPublish(
      'Artifact',
      {
        url: 'https://claude.ai/artifact/FPwQRzviTAZHuQHWBJ7tvR',
        root: `${SCRATCH}/hw`,
        file_path: `${SCRATCH}/hw/project/Main.dc.html`
      },
      TYPE_DATA_UPDATED
    )
    expect(event).toMatchObject({
      artifactKey: 'FPwQRzviTAZHuQHWBJ7tvR',
      versionNumber: 9,
      versionId: '1796679333-747b',
      typeUrl: 'https://claude.ai/artifact/QKN21svewxgyPb6SYRqWnd',
      renderMode: 'claude-viewer',
      sourceFiles: []
    })
  })

  it('lists supporting files, resolving relative sources against root', () => {
    const event = parseClaudeArtifactPublish(
      'Artifact',
      {
        file_path: `${SCRATCH}/site/index.html`,
        root: `${SCRATCH}/site`,
        files: {
          'app.css': 'app.css',
          'img/logo.png': { from: 'assets/logo.png', contentType: 'image/png' },
          'old.js': null
        }
      },
      PAGE_CREATED
    )
    expect(event?.sourceFiles).toEqual([
      { publishedPath: 'index.html', localPath: `${SCRATCH}/site/index.html` },
      { publishedPath: 'app.css', localPath: `${SCRATCH}/site/app.css` },
      { publishedPath: 'img/logo.png', localPath: `${SCRATCH}/site/assets/logo.png` }
    ])
  })

  it('keeps relative sources relative when there is no root', () => {
    const event = parseClaudeArtifactPublish(
      'Artifact',
      { file_path: 'out/page.html', files: { 'a.css': 'out/a.css' } },
      PAGE_CREATED
    )
    expect(event?.sourceFiles).toEqual([
      { publishedPath: 'index.html', localPath: 'out/page.html' },
      { publishedPath: 'a.css', localPath: 'out/a.css' }
    ])
  })

  it('joins Windows roots with backslashes', () => {
    const event = parseClaudeArtifactPublish(
      'Artifact',
      {
        file_path: 'C:\\work\\site\\index.html',
        root: 'C:\\work\\site',
        files: { 'css/a.css': 'css/a.css' }
      },
      PAGE_CREATED
    )
    expect(event?.sourceFiles[1]).toEqual({
      publishedPath: 'css/a.css',
      localPath: 'C:\\work\\site\\css\\a.css'
    })
  })

  it('uses claude-viewer for pages that need claude.ai or files copied server side', () => {
    expect(
      parseClaudeArtifactPublish(
        'Artifact',
        { file_path: `${SCRATCH}/poll.html`, capabilities: { db: {} } },
        PAGE_CREATED
      )?.renderMode
    ).toBe('claude-viewer')
    expect(
      parseClaudeArtifactPublish(
        'Artifact',
        {
          file_path: `${SCRATCH}/deck.html`,
          files: {
            'ds.css': {
              artifact: 'https://claude.ai/artifact/AbCdEfGhIjKlMnOpQrStUv',
              path: 'ds.css'
            }
          }
        },
        PAGE_CREATED
      )?.renderMode
    ).toBe('claude-viewer')
    expect(
      parseClaudeArtifactPublish('Artifact', { file_path: `${SCRATCH}/notes.md` }, PAGE_CREATED)
        ?.renderMode
    ).toBe('claude-viewer')
  })

  it('ignores calls that publish nothing', () => {
    const url = 'https://claude.ai/artifact/FPwQRzviTAZHuQHWBJ7tvR'
    const opened = `Opened the Artifact at ${url} for the user. Nothing was published or changed.`
    expect(parseClaudeArtifactPublish('Artifact', { action: 'open', url }, opened)).toBeNull()
    expect(
      parseClaudeArtifactPublish(
        'Artifact',
        { action: 'read', url },
        `File of an Artifact saved ${url}`
      )
    ).toBeNull()
    expect(parseClaudeArtifactPublish('Artifact', { action: 'list' }, `- ${url}`)).toBeNull()
    expect(
      parseClaudeArtifactPublish(
        'Artifact',
        { action: 'quickstart', intent: 'design' },
        TYPE_CREATED
      )
    ).toBeNull()
    expect(parseClaudeArtifactPublish('Artifact', { action: 'delete', url }, '')).toBeNull()
    expect(
      parseClaudeArtifactPublish(
        'Artifact',
        { action: 'publish', url, asset: true, file_paths: ['/a.png'] },
        `Assets uploaded: 1 of 1 files are now stored in the artifact ${url}`
      )
    ).toBeNull()
  })

  it('ignores failures, other tools and unreadable values', () => {
    expect(
      parseClaudeArtifactPublish('Artifact', { file_path: '/x.html' }, 'Error: publish refused')
    ).toBeNull()
    expect(parseClaudeArtifactPublish('Bash', { command: 'echo' }, PAGE_CREATED)).toBeNull()
    expect(parseClaudeArtifactPublish('Artifact', null, PAGE_CREATED)).toBeNull()
    expect(parseClaudeArtifactPublish('Artifact', { file_path: '/x.html' }, 42)).toBeNull()
    expect(
      parseClaudeArtifactPublish(
        'Artifact',
        { file_path: '/x.html' },
        'Published /x.html at https://evil.example/artifact/AbCdEfGhIjKlMnOpQrStUv (Version 1, version id 1-a)'
      )
    ).toBeNull()
  })

  it('accepts MCP-prefixed tool names that end in Artifact', () => {
    expect(
      parseClaudeArtifactPublish('mcp__claude__Artifact', { file_path: '/x.html' }, PAGE_CREATED)
    ).not.toBeNull()
    expect(
      parseClaudeArtifactPublish('ArtifactComments', { file_path: '/x.html' }, PAGE_CREATED)
    ).toBeNull()
  })
})

describe('parseClaudeArtifactUrl', () => {
  it('finds both link shapes inside text', () => {
    expect(
      parseClaudeArtifactUrl('mira https://claude.ai/artifact/5BLZHbn4X7qqgDZVKeZrDi.')
    ).toEqual({
      artifactUrl: 'https://claude.ai/artifact/5BLZHbn4X7qqgDZVKeZrDi',
      artifactKey: '5BLZHbn4X7qqgDZVKeZrDi'
    })
    expect(parseClaudeArtifactUrl(`(${CODE_URL})`)).toEqual({
      artifactUrl: CODE_URL,
      artifactKey: '21d60b68-38de-4497-9c0b-7e1b200ad555'
    })
  })

  it('rejects other hosts and look-alikes', () => {
    expect(
      parseClaudeArtifactUrl('https://claude.ai.evil.com/artifact/5BLZHbn4X7qqgDZVKeZrDi')
    ).toBeNull()
    expect(parseClaudeArtifactUrl('http://claude.ai/artifact/5BLZHbn4X7qqgDZVKeZrDi')).toBeNull()
    expect(parseClaudeArtifactUrl('https://claude.ai/chat/5BLZHbn4X7qqgDZVKeZrDi')).toBeNull()
    expect(parseClaudeArtifactUrl('no link here')).toBeNull()
  })
})

describe('claudeArtifactRenderMode', () => {
  it('reads only the publish input', () => {
    expect(claudeArtifactRenderMode({ file_path: '/a.html' })).toBe('topo-copy')
    expect(
      claudeArtifactRenderMode({ type_url: 'https://claude.ai/artifact/QKN21svewxgyPb6SYRqWnd' })
    ).toBe('claude-viewer')
    expect(claudeArtifactRenderMode({ file_path: '/a.html', capabilities: {} })).toBe('topo-copy')
    expect(claudeArtifactRenderMode(undefined)).toBe('topo-copy')
  })
})
