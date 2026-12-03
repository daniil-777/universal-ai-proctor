/**
 * The form of a stage's configuration, generated from its `Config` JSON Schema (GET /v1/stages, spec/09: "No
 * hand-written form per stage. Unknown schema features fall back to a JSON editor").
 *
 * Each top-level property becomes one field. Booleans, numbers, integers, strings and string enums get their own
 * control; a nullable value (`anyOf: [X, {type: null}]`) is X that may be left empty; everything else (objects,
 * arrays, references to `$defs`) is edited as JSON. Only values that differ from the schema's defaults are sent.
 */

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Schema = Record<string, unknown>

export type FieldKind = 'boolean' | 'integer' | 'number' | 'string' | 'enum' | 'json'

export interface SchemaField {
  name: string
  title: string
  description: string
  kind: FieldKind
  nullable: boolean
  default: Json | undefined
  minimum?: number
  maximum?: number
  options?: string[]
}

const isObject = (value: unknown): value is Schema => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The one non-null branch of `anyOf: [X, {type: "null"}]`, or the schema itself. */
function unwrapNullable(schema: Schema): { schema: Schema; nullable: boolean } {
  const anyOf = schema.anyOf
  if (Array.isArray(anyOf)) {
    const branches = anyOf.filter(isObject)
    const rest = branches.filter((branch) => branch.type !== 'null')
    if (rest.length === 1 && branches.length === 2) return { schema: { ...rest[0], ...schema, anyOf: undefined }, nullable: true }
  }
  return { schema, nullable: false }
}

function kindOf(schema: Schema): FieldKind {
  if (Array.isArray(schema.enum) && schema.enum.every((value) => typeof value === 'string')) return 'enum'
  if (schema.type === 'boolean') return 'boolean'
  if (schema.type === 'integer') return 'integer'
  if (schema.type === 'number') return 'number'
  if (schema.type === 'string') return 'string'
  return 'json'
}

const bound = (value: unknown) => (typeof value === 'number' ? value : undefined)

/** The fields of a configuration schema, in the order the schema lists them. */
export function fieldsOf(schema: unknown): SchemaField[] {
  if (!isObject(schema) || !isObject(schema.properties)) return []
  return Object.entries(schema.properties).flatMap(([name, raw]) => {
    if (!isObject(raw)) return []
    const { schema: property, nullable } = unwrapNullable(raw)
    const kind = kindOf(property)
    const field: SchemaField = {
      name,
      title: typeof property.title === 'string' ? property.title : name,
      description: typeof property.description === 'string' ? property.description : '',
      kind,
      nullable,
      default: property.default as Json | undefined,
      minimum: bound(property.minimum) ?? bound(property.exclusiveMinimum),
      maximum: bound(property.maximum) ?? bound(property.exclusiveMaximum),
    }
    if (kind === 'enum') field.options = (property.enum as string[]).slice()
    return [field]
  })
}

/** The text a field starts with: its default, as the control shows it. */
export function initialText(field: SchemaField): string {
  if (field.default === undefined || field.default === null) return ''
  if (field.kind === 'json') return JSON.stringify(field.default)
  return typeof field.default === 'object' ? JSON.stringify(field.default) : String(field.default)
}

export type ParsedValue = { ok: true; value: Json } | { ok: false; error: 'number' | 'integer' | 'range' | 'json' }

/** The value a field's text stands for, checked against the schema's type and bounds. */
export function parseField(field: SchemaField, text: string): ParsedValue {
  const trimmed = text.trim()
  if (trimmed === '' && (field.nullable || field.kind === 'string')) return { ok: true, value: field.kind === 'string' && !field.nullable ? '' : null }
  switch (field.kind) {
    case 'boolean':
      return { ok: true, value: trimmed === 'true' }
    case 'integer':
    case 'number': {
      const value = Number(trimmed)
      if (trimmed === '' || !Number.isFinite(value)) return { ok: false, error: 'number' }
      if (field.kind === 'integer' && !Number.isInteger(value)) return { ok: false, error: 'integer' }
      if ((field.minimum !== undefined && value < field.minimum) || (field.maximum !== undefined && value > field.maximum)) return { ok: false, error: 'range' }
      return { ok: true, value }
    }
    case 'json':
      try {
        return { ok: true, value: JSON.parse(trimmed) as Json }
      } catch {
        return { ok: false, error: 'json' }
      }
    default:
      return { ok: true, value: trimmed }
  }
}

/** The values to send: only those that parse and differ from the default. */
export function changedValues(fields: readonly SchemaField[], texts: Readonly<Record<string, string>>): Record<string, Json> {
  const set: Record<string, Json> = {}
  for (const field of fields) {
    const text = texts[field.name]
    if (text === undefined) continue
    const parsed = parseField(field, text)
    if (parsed.ok && JSON.stringify(parsed.value) !== JSON.stringify(field.default ?? null)) set[field.name] = parsed.value
  }
  return set
}
