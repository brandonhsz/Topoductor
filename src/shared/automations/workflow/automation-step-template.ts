import { isRecord } from '../../agent-status/child-work/agent-status-child-work-value-guards'
export type AutomationStepTemplateValue = {
  output: string
  /** Present when the step declared `returns`; paths like `.output.field` read into it. */
  structured?: unknown
}

export type AutomationStepTemplateContext = {
  previous: AutomationStepTemplateValue | null
  steps: Readonly<Record<string, AutomationStepTemplateValue>>
}

const REFERENCE_PATTERN =
  /\{\{\s*(previous|steps\.([A-Za-z0-9][A-Za-z0-9_-]*))\.output((?:\.[A-Za-z0-9_-]+)*)\s*\}\}/g

export function automationStepTemplateReferences(template: string): {
  previous: boolean
  stepIds: string[]
} {
  let previous = false
  const stepIds = new Set<string>()
  for (const match of template.matchAll(REFERENCE_PATTERN)) {
    if (match[1] === 'previous') {
      previous = true
    } else if (match[2]) {
      stepIds.add(match[2])
    }
  }
  return { previous, stepIds: [...stepIds] }
}

function readKey(value: unknown, key: string): unknown {
  if (Array.isArray(value)) {
    return /^\d+$/.test(key) ? value[Number(key)] : undefined
  }
  if (!isRecord(value) || !Object.hasOwn(value, key)) {
    return undefined
  }
  return value[key]
}

function readPath(value: unknown, path: readonly string[]): unknown {
  let current = value
  for (const key of path) {
    current = readKey(current, key)
    if (current === undefined) {
      return undefined
    }
  }
  return current
}

function renderValue(value: AutomationStepTemplateValue | null, path: readonly string[]): string {
  if (!value) {
    return ''
  }
  if (path.length === 0) {
    return value.output
  }
  const found = readPath(value.structured, path)
  if (found === undefined || found === null) {
    return ''
  }
  return typeof found === 'string' ? found : JSON.stringify(found)
}

/** Missing values render empty: definitions were validated at save time, so a gap means the step produced nothing. */
export function renderAutomationStepTemplate(
  template: string,
  context: AutomationStepTemplateContext
): string {
  return template.replace(
    REFERENCE_PATTERN,
    (_match, _source: string, stepId: string | undefined, rawPath: string) => {
      const path = rawPath ? rawPath.slice(1).split('.') : []
      return renderValue(stepId ? (context.steps[stepId] ?? null) : context.previous, path)
    }
  )
}
