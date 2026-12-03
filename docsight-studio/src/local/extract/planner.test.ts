/**
 * The rules planner against docsight's own: `fixtures/planner-golden.json` holds the TaskSpec that
 * `planning/planner.py` `plan_rules` returns with the finance pack as the only pack, and `reads_values` of
 * `core/pipeline_task.py` for it (asks in English, German, French and Italian).
 */
import { describe, expect, it } from 'vitest'

import type { Budget, TaskSpec } from '@/api/types'

import golden from './fixtures/planner-golden.json'
import { planTask, readsValues } from './index'

interface PlannerCase {
  ask: string
  output_schema?: Record<string, unknown>
  budget?: Partial<Budget>
  expected: TaskSpec
  reads_values: boolean
}

const cases = golden as unknown as PlannerCase[]

describe('planTask, as plan_rules plans', () => {
  it.each(cases.map((c) => [c.ask, c] as const))('%s', (_, c) => {
    expect(planTask(c.ask, { outputSchema: c.output_schema ?? null, budget: c.budget })).toEqual(c.expected)
  })

  it('covers asks in four languages, an output schema and a budget', () => {
    expect(cases.length).toBeGreaterThanOrEqual(25)
    expect(cases.some((c) => c.output_schema)).toBe(true)
    expect(cases.some((c) => c.budget)).toBe(true)
  })

  it('refuses an output-schema property that is not a field name, as FieldSpec validation does', () => {
    const outputSchema = { type: 'object', properties: { 'Bad Name': { type: 'string' } } }
    expect(() => planTask('x', { outputSchema })).toThrow()
  })
})

describe('readsValues, as reads_values says', () => {
  it.each(cases.map((c) => [c.ask, c] as const))('%s', (_, c) => {
    expect(readsValues(c.expected)).toBe(c.reads_values)
  })
})
