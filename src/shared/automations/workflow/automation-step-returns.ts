/** A JSON-schema subset: type, properties, required, items, enum. */
export type AutomationReturnsSchema = {
  type?: AutomationReturnsType
  description?: string
  properties?: Record<string, AutomationReturnsSchema>
  required?: readonly string[]
  items?: AutomationReturnsSchema
  enum?: readonly (string | number | boolean | null)[]
}

type AutomationReturnsType =
  | 'object'
  | 'array'
  | 'string'
  | 'number'
  | 'integer'
  | 'boolean'
  | 'null'

const TYPES = new Set<string>(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'])
const KEYS = new Set(['type', 'description', 'properties', 'required', 'items', 'enum'])
const MAX_DEPTH = 6
const MAX_REPORTED_ERRORS = 8

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Null when `schema` is usable; otherwise why not, phrased to follow "returns ". */
export function isAutomationReturnsSchema(value: unknown): value is AutomationReturnsSchema {
  return isPlainObject(value) && automationReturnsSchemaProblem(value) === null
}

export function automationReturnsSchemaProblem(schema: unknown, depth = 0): string | null {
  if (depth > MAX_DEPTH) {
    return `nests deeper than ${MAX_DEPTH} levels.`
  }
  if (!isPlainObject(schema)) {
    return 'must be a JSON schema object.'
  }
  const unknownKey = Object.keys(schema).find((key) => !KEYS.has(key))
  if (unknownKey) {
    return `uses unsupported keyword "${unknownKey}" (supported: ${[...KEYS].join(', ')}).`
  }
  if (schema.type !== undefined && (typeof schema.type !== 'string' || !TYPES.has(schema.type))) {
    return `has unknown type ${JSON.stringify(schema.type)}.`
  }
  if (schema.description !== undefined && typeof schema.description !== 'string') {
    return 'description must be text.'
  }
  if (
    schema.enum !== undefined &&
    (!Array.isArray(schema.enum) ||
      schema.enum.length === 0 ||
      schema.enum.some((entry) => entry !== null && typeof entry === 'object'))
  ) {
    return 'enum must be a non-empty list of plain values.'
  }
  if (
    schema.required !== undefined &&
    (!Array.isArray(schema.required) || schema.required.some((key) => typeof key !== 'string'))
  ) {
    return 'required must be a list of property names.'
  }
  if (schema.properties !== undefined) {
    if (!isPlainObject(schema.properties)) {
      return 'properties must be an object.'
    }
    for (const value of Object.values(schema.properties)) {
      const problem = automationReturnsSchemaProblem(value, depth + 1)
      if (problem) {
        return problem
      }
    }
  }
  if (schema.items !== undefined) {
    return automationReturnsSchemaProblem(schema.items, depth + 1)
  }
  return null
}

function typeMatches(type: AutomationReturnsType, value: unknown): boolean {
  switch (type) {
    case 'object':
      return isPlainObject(value)
    case 'array':
      return Array.isArray(value)
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value)
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
    case 'null':
      return value === null
    case 'boolean':
    case 'string':
      return typeof value === type
  }
}

function collectErrors(
  value: unknown,
  schema: AutomationReturnsSchema,
  path: string,
  errors: string[]
): void {
  if (schema.type && !typeMatches(schema.type, value)) {
    errors.push(`${path} must be ${schema.type === 'integer' ? 'an' : 'a'} ${schema.type}`)
    return
  }
  if (schema.enum && !schema.enum.some((entry) => entry === value)) {
    errors.push(
      `${path} must be one of ${schema.enum.map((entry) => JSON.stringify(entry)).join(', ')}`
    )
  }
  if (isPlainObject(value)) {
    for (const key of schema.required ?? []) {
      if (!Object.hasOwn(value, key)) {
        errors.push(`${path}.${key} is required`)
      }
    }
    for (const [key, child] of Object.entries(schema.properties ?? {})) {
      if (Object.hasOwn(value, key)) {
        collectErrors(value[key], child, `${path}.${key}`, errors)
      }
    }
  }
  if (Array.isArray(value) && schema.items) {
    for (const [index, entry] of value.entries()) {
      collectErrors(entry, schema.items, `${path}[${index}]`, errors)
    }
  }
}

export function validateAutomationReturns(
  value: unknown,
  schema: AutomationReturnsSchema
): string[] {
  const errors: string[] = []
  collectErrors(value, schema, '$', errors)
  return errors.slice(0, MAX_REPORTED_ERRORS)
}

function parseJson(text: string): { ok: true; value: unknown } | null {
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch {
    return null
  }
}

/** Prefers the last fenced json block, then the whole reply, then the outermost braces. */
export function extractAutomationReturnsValue(
  reply: string
): { ok: true; value: unknown } | { ok: false; error: string } {
  const fenced = [...reply.matchAll(/```(?:json)?\s*\n([\s\S]*?)```/g)].map((match) => match[1]!)
  const candidates = [...fenced.toReversed(), reply.trim()]
  for (const [open, close] of [
    ['{', '}'],
    ['[', ']']
  ] as const) {
    const start = reply.indexOf(open)
    const end = reply.lastIndexOf(close)
    if (start !== -1 && end > start) {
      candidates.push(reply.slice(start, end + 1))
    }
  }
  for (const candidate of candidates) {
    const parsed = parseJson(candidate.trim())
    if (parsed) {
      return parsed
    }
  }
  return { ok: false, error: 'the reply did not contain a JSON value' }
}

export function checkAutomationReturns(
  reply: string,
  schema: AutomationReturnsSchema
): { ok: true; value: unknown } | { ok: false; errors: string[] } {
  const extracted = extractAutomationReturnsValue(reply)
  if (!extracted.ok) {
    return { ok: false, errors: [extracted.error] }
  }
  const errors = validateAutomationReturns(extracted.value, schema)
  return errors.length ? { ok: false, errors } : { ok: true, value: extracted.value }
}

function schemaBlock(schema: AutomationReturnsSchema): string {
  return `\`\`\`json\n${JSON.stringify(schema, null, 2)}\n\`\`\``
}

export function automationReturnsInstruction(schema: AutomationReturnsSchema): string {
  return `\n\nWhen you finish, end your reply with one \`\`\`json code block holding a value that matches this JSON schema:\n${schemaBlock(schema)}`
}

export function automationReturnsCorrectionPrompt(
  errors: readonly string[],
  schema: AutomationReturnsSchema
): string {
  return `Your last reply did not include the required JSON result (${errors.join('; ')}). Reply with only one \`\`\`json code block holding a value that matches this JSON schema:\n${schemaBlock(schema)}`
}
