import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const FILE_OPEN_SYMLINK_HINT =
  "Check where symlinks or Windows junctions lead. To open a trusted file outside the host's allowed directories, select it yourself in the desktop app on that host."

export const FILE_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['file', 'open'],
    summary:
      'Open a file as a tab in its worktree without changing your view; --focus brings you to it',
    rootHelp: {
      section: 'Files',
      summary: 'Open a file as a tab, view stays put (--focus brings you to it)'
    },
    usage:
      'topo file open <path> [--line <n> [--column <n>]] [--worktree <selector>] [--focus] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'path', 'line', 'column', 'worktree', 'focus'],
    positionalArgs: ['path'],
    notes: [
      '--line and --column use 1-based positions; --column requires --line. Without --focus, the position is applied when you select the file. Markdown opens in source view for positioning. Older hosts open the file without positioning.',
      'The file opens as a tab in that worktree without changing what you are looking at, even in the worktree on screen. --focus brings you to it; agents should pass --focus only when the user asked to see the file.',
      'The path may be relative to the selected worktree or an absolute path inside that worktree. A leading ./ or ../ resolves from the current directory locally. When --worktree is omitted, local CLI calls infer the current Topo worktree from cwd.',
      FILE_OPEN_SYMLINK_HINT,
      'A server with no app window (`topo serve`, topod) cannot open tabs, so this fails with renderer_unavailable and opens nothing.'
    ],
    examples: [
      'topo file open src/App.tsx',
      'topo file open src/App.tsx --line 42 --column 7 --focus',
      'topo file open --path docs/readme.md --worktree active --focus'
    ]
  },
  {
    path: ['file', 'diff'],
    summary:
      'Open a file diff as a tab in its worktree without changing your view; --focus brings you to it',
    rootHelp: {
      section: 'Files',
      summary: 'Open a file diff as a tab, view stays put (--focus brings you to it)'
    },
    usage: 'topo file diff <path> [--staged] [--worktree <selector>] [--focus] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'path', 'staged', 'worktree', 'focus'],
    positionalArgs: ['path'],
    notes: [
      'The file opens as a tab in that worktree without changing what you are looking at, even in the worktree on screen. --focus brings you to it; agents should pass --focus only when the user asked to see the file.',
      'Diffs default to unstaged changes. Pass --staged to open the staged source-control diff.',
      'The path may be relative to the selected worktree or an absolute path inside that worktree. A leading ./ or ../ resolves from the current directory locally.'
    ],
    examples: [
      'topo file diff src/App.tsx',
      'topo file diff --path package.json --staged --worktree branch:feature'
    ]
  },
  {
    path: ['file', 'open-changed'],
    summary:
      'Open all git-changed files as tabs without changing your view; --focus brings you to them',
    rootHelp: {
      section: 'Files',
      summary: 'Open changed files as tabs, view stays put (--focus brings you there)'
    },
    usage:
      'topo file open-changed [--mode edit|diff|both] [--worktree <selector>] [--focus] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'mode', 'worktree', 'focus'],
    notes: [
      'The files open as tabs in that worktree without changing what you are looking at, even in the worktree on screen. --focus brings you to them; agents should pass --focus only when the user asked to see the files.',
      'For v1, changed files come from git status for the selected worktree.',
      'The default mode is diff. Edit mode skips deleted files because there is no file to open.'
    ],
    examples: [
      'topo file open-changed',
      'topo file open-changed --mode both',
      'topo file open-changed --mode diff --worktree active'
    ]
  },
  {
    path: ['file', 'pull'],
    summary: 'Copy one file from a workspace on a paired server to this machine',
    usage:
      'topo file pull <path> --environment <server> --worktree <selector> [--out <path>] [--force] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'path', 'worktree', 'out', 'force'],
    booleanFlags: ['force'],
    positionalArgs: ['path'],
    notes: [
      'The path is relative to that workspace. Files Git ignores, such as build output, can be copied too.',
      'Copies one file of any size; zip a folder (such as an .app or .xcarchive) there first.',
      'Saves in the current directory under the same name; --out picks another path, and --force replaces an existing file.'
    ],
    examples: [
      'topo file pull build/App.ipa --environment mac-mini --worktree id:<worktreeId>',
      'topo file pull build/App.ipa --environment mac-mini --worktree branch:ios-build --out dist/App.ipa'
    ]
  }
]
