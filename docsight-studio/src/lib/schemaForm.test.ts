import { describe, expect, it } from 'vitest'

import { changedValues, fieldsOf, initialText, parseField } from './schemaForm'

/** Shaped like the `config_schema` of a real stage (GET /v1/stages), as Pydantic writes it. */
const SCHEMA = {
  additionalProperties: false,
  description: 'Thresholds of assess.',
  properties: {
    long_side: { default: 1000, description: 'Long side of the copy that is measured', maximum: 4000, minimum: 200, title: 'Long Side', type: 'integer' },
    blur: { default: 0.35, exclusiveMinimum: 0, maximum: 1, title: 'Blur', type: 'number' },
    furniture: { default: false, title: 'Furniture', type: 'boolean' },
    mode: { default: 'fast', enum: ['fast', 'accurate'], title: 'Mode', type: 'string' },
    json_indent: { anyOf: [{ maximum: 8, minimum: 0, type: 'integer' }, { type: 'null' }], default: null, title: 'Json Indent' },
    join: { $ref: '#/$defs/TableJoinConfig' },
    languages: { default: ['en'], items: { type: 'string' }, type: 'array' },
  },
  $defs: { TableJoinConfig: { properties: { band: { default: 0.35, type: 'number' } }, type: 'object' } },
}

describe('fieldsOf', () => {
  it('makes one field per property, with a control for each simple type and JSON for the rest', () => {
    const fields = fieldsOf(SCHEMA)
    expect(fields.map((field) => [field.name, field.kind, field.nullable])).toEqual([
      ['long_side', 'integer', false],
      ['blur', 'number', false],
      ['furniture', 'boolean', false],
      ['mode', 'enum', false],
      ['json_indent', 'integer', true],
      ['join', 'json', false],
      ['languages', 'json', false],
    ])
    expect(fields[0]).toMatchObject({ title: 'Long Side', minimum: 200, maximum: 4000, default: 1000 })
    expect(fields[3]!.options).toEqual(['fast', 'accurate'])
    expect(fields[4]).toMatchObject({ minimum: 0, maximum: 8, default: null })
  })

  it('gives nothing for a stage without a schema', () => {
    expect(fieldsOf(null)).toEqual([])
    expect(fieldsOf({ type: 'object' })).toEqual([])
  })
})

describe('parseField and changedValues', () => {
  const fields = fieldsOf(SCHEMA)
  const byName = Object.fromEntries(fields.map((field) => [field.name, field]))

  it('checks numbers against the type and the bounds', () => {
    expect(parseField(byName.long_side!, '1500')).toEqual({ ok: true, value: 1500 })
    expect(parseField(byName.long_side!, '15.5')).toEqual({ ok: false, error: 'integer' })
    expect(parseField(byName.long_side!, '100')).toEqual({ ok: false, error: 'range' })
    expect(parseField(byName.long_side!, 'x')).toEqual({ ok: false, error: 'number' })
    expect(parseField(byName.json_indent!, '')).toEqual({ ok: true, value: null })
    expect(parseField(byName.languages!, '["de", "fr"]')).toEqual({ ok: true, value: ['de', 'fr'] })
    expect(parseField(byName.languages!, '[de')).toEqual({ ok: false, error: 'json' })
  })

  it('sends only what differs from the defaults', () => {
    const texts = Object.fromEntries(fields.map((field) => [field.name, initialText(field)]))
    expect(changedValues(fields, texts)).toEqual({})
    expect(changedValues(fields, { ...texts, long_side: '2000', furniture: 'true', mode: 'accurate', languages: '["de"]' })).toEqual({
      long_side: 2000,
      furniture: true,
      mode: 'accurate',
      languages: ['de'],
    })
  })
})
