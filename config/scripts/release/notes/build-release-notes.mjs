// Builds the "Novedades" block for a release body from the PRs merged since the previous tag.
// Deterministic (prefixes, labels and leading verbs; no LLM). Edit the published body by hand with
// `gh release edit <tag> --notes-file`.
//
// Usage: node config/scripts/release/notes/build-release-notes.mjs --previous-tag v1.4.308 [--head HEAD] [--repo owner/name]
import { execFileSync } from 'node:child_process'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import {
  buildReleaseNotesContent,
  firstSentenceOfPullBody
} from '../../../../src/shared/release-notes/release-notes-classify.ts'
import { serializeReleaseNotesBlock } from '../../../../src/shared/release-notes/release-notes-markdown.ts'

function readArgs(argv) {
  const args = { head: 'HEAD', repo: process.env.GITHUB_REPOSITORY ?? 'brandonhsz/Topoductor' }
  const keys = { '--previous-tag': 'previousTag', '--head': 'head', '--repo': 'repo' }
  for (let i = 0; i < argv.length; i++) {
    const key = keys[argv[i]]
    if (key && argv[i + 1] !== undefined) {
      args[key] = argv[i + 1]
      i++
    }
  }
  return args
}

function run(command, args) {
  return execFileSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
}

/** PR numbers of squash merges in the range, oldest first. */
export function pullNumbersFromSubjects(subjects) {
  const numbers = []
  for (const subject of subjects) {
    const match = subject.match(/\(#(\d+)\)\s*$/)
    if (match && !numbers.includes(Number(match[1]))) {
      numbers.push(Number(match[1]))
    }
  }
  return numbers
}

function mergedPullNumbers(previousTag, head) {
  const range = previousTag ? `${previousTag}..${head}` : head
  const subjects = run('git', ['log', '--reverse', '--format=%s', range]).split('\n')
  return pullNumbersFromSubjects(subjects)
}

function readPull(repo, number) {
  const json = run('gh', [
    'pr',
    'view',
    String(number),
    '--repo',
    repo,
    '--json',
    'title,body,labels'
  ])
  const pull = JSON.parse(json)
  return {
    title: pull.title,
    body: pull.body ?? '',
    labels: pull.labels.map((label) => label.name)
  }
}

export function collectChanges({ repo, previousTag, head }, io = { readPull, mergedPullNumbers }) {
  const changes = []
  for (const number of io.mergedPullNumbers(previousTag, head)) {
    let pull
    try {
      pull = io.readPull(repo, number)
    } catch (error) {
      console.error(`Skipping #${number}: ${error.message}`)
      continue
    }
    changes.push({
      title: pull.title,
      labels: pull.labels,
      origin: 'topo',
      description: firstSentenceOfPullBody(pull.body)
    })
  }
  return changes
}

export function main(argv = process.argv.slice(2)) {
  const args = readArgs(argv)
  const content = buildReleaseNotesContent(collectChanges(args))
  if (content.entries.length === 0) {
    return 0
  }
  process.stdout.write(`${serializeReleaseNotesBlock(content)}\n`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main())
}
