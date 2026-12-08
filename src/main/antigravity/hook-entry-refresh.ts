import { getNodeValue, parseTree, type Edit, type Node, type ParseError } from 'jsonc-parser'
import { hookDefinitionHasManagedCommand } from '../agent-hooks/installation/commands/managed-hook-command-matching'
import type { HookDefinition } from '../agent-hooks/installation/configuration/hook-config-schema'
import {
  ANTIGRAVITY_EVENTS,
  ANTIGRAVITY_HOOK_BUNDLE_NAME,
  type AntigravityEvent
} from './hook-events'
import { createAntigravityManagedCommandMatcher } from './hooks-json-bundle'

// A duplicated key resolves to its last occurrence, as JSON.parse reads it.
function findActiveJsonNode(tree: Node | undefined, path: readonly string[]): Node | undefined {
  let node = tree
  for (const key of path) {
    node =
      node?.type === 'object'
        ? node.children?.findLast((property) => property.children?.[0]?.value === key)
            ?.children?.[1]
        : undefined
  }
  return node
}

function applyOrderedEdits(content: string, edits: readonly Edit[]): string {
  const sorted = [...edits].sort((a, b) => a.offset - b.offset)
  const parts: string[] = []
  let pos = 0
  for (const edit of sorted) {
    if (edit.offset < pos) {
      throw new Error(`Overlapping JSON edit at offset ${edit.offset}`)
    }
    parts.push(content.slice(pos, edit.offset), edit.content)
    pos = edit.offset + edit.length
  }
  parts.push(content.slice(pos))
  return parts.join('')
}

function removeArgumentProperties(node: Node, edits: Edit[]): void {
  const properties = node.children ?? []
  for (let index = 0; index < properties.length; index++) {
    if (properties[index].children?.[0]?.value !== 'args') {
      continue
    }
    const first = index
    while (properties[index + 1]?.children?.[0]?.value === 'args') {
      index++
    }
    const previous = properties[first - 1]
    const next = properties[index + 1]
    const start = next || !previous ? properties[first].offset : previous.offset + previous.length
    const end = next?.offset ?? properties[index].offset + properties[index].length
    edits.push({ offset: start, length: end - start, content: '' })
  }
}

export function refreshAntigravityHookEntries(
  raw: string,
  commandForEvent: (event: AntigravityEvent, existingCommand: string) => string | undefined
): string {
  const bom = raw.charCodeAt(0) === 0xfeff ? '\ufeff' : ''
  const content = bom ? raw.slice(1) : raw
  const errors: ParseError[] = []
  const tree = parseTree(content, errors, { disallowComments: true, allowTrailingComma: false })
  if (!tree || tree.type !== 'object' || errors.length > 0) {
    return raw
  }
  const bundle = findActiveJsonNode(tree, [ANTIGRAVITY_HOOK_BUNDLE_NAME])
  const isManaged = createAntigravityManagedCommandMatcher()
  const edits: Edit[] = []
  const replace = (node: Node | undefined, command: string | undefined): boolean => {
    if (command === undefined) {
      return false
    }
    if (node && node.value !== command) {
      edits.push({ offset: node.offset, length: node.length, content: JSON.stringify(command) })
    }
    return true
  }
  for (const event of ANTIGRAVITY_EVENTS) {
    const definitions = findActiveJsonNode(bundle, [event.eventName])
    if (definitions?.type !== 'array') {
      continue
    }
    for (const node of definitions.children ?? []) {
      const definition: HookDefinition = getNodeValue(node)
      if (!hookDefinitionHasManagedCommand(definition, isManaged)) {
        continue
      }
      for (const key of ['command', 'bash', 'powershell'] as const) {
        const existing = definition[key]
        if (typeof existing === 'string' && isManaged(existing)) {
          replace(findActiveJsonNode(node, [key]), commandForEvent(event, existing))
        }
      }
      const hooks = findActiveJsonNode(node, ['hooks'])
      if (hooks?.type !== 'array') {
        continue
      }
      for (const hookNode of hooks.children ?? []) {
        const hook: HookDefinition = { hooks: [getNodeValue(hookNode)] }
        const existing = hook.hooks?.[0]?.command
        if (!hookDefinitionHasManagedCommand(hook, isManaged) || typeof existing !== 'string') {
          continue
        }
        if (replace(findActiveJsonNode(hookNode, ['command']), commandForEvent(event, existing))) {
          removeArgumentProperties(hookNode, edits)
        }
      }
    }
  }
  if (edits.length === 0) {
    return raw
  }
  return bom + applyOrderedEdits(content, edits)
}
