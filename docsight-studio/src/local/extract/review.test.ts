/**
 * Review against docsight's `core/jobs_review.py`: `fixtures/review-golden.json` holds the queue `queue` builds
 * from records of `extract-golden.json`, and each record after `reviewed` laid a log of actions over it (or the
 * error docsight raised for the actions: `input.invalid` from `ReviewAction`, `review.not_found` from `submit`).
 */
import { describe, expect, it } from 'vitest'

import type { ResultRecord, TaskSpec } from '@/api/types'

import extracted from './fixtures/extract-golden.json'
import golden from './fixtures/review-golden.json'
import { applyReview, ReviewError, reviewItems, type ReviewAction } from './index'

interface Sequence {
  name: string
  of: string
  actions: ReviewAction[]
  after?: ResultRecord
  error?: string
}

const byName = new Map((extracted as unknown as Array<{ name: string; record: ResultRecord; task: TaskSpec }>)
  .map((g) => [g.name, g]))
const record = (name: string): ResultRecord => byName.get(name)?.record as ResultRecord
const task = byName.get('en_invoice')?.task as TaskSpec

/** Evidence docsight writes for a correction is a plain mapping without `cell`; the Studio's type always has it. */
function withCell(item: ResultRecord): ResultRecord {
  const fields = Object.fromEntries(Object.entries(item.fields).map(([name, leaf]) =>
    [name, { ...leaf, evidence: leaf.evidence.map((e) => ({ ...e, cell: (e as Partial<typeof e>).cell ?? null })) }]))
  return { ...item, fields }
}

describe('reviewItems, as queue orders them', () => {
  it('lists rejected before flagged, then the least confident, by document', () => {
    expect(reviewItems(golden.records.map(record))).toEqual(golden.queue)
  })
})

describe.each((golden.sequences as unknown as Sequence[]).map((s) => [s.name, s] as const))('%s', (_, s) => {
  const run = (): ResultRecord => s.actions.reduce((current, action) =>
    applyReview(current, task, action, current.doc_ids[0] ?? ''), record(s.of))

  if (s.error !== undefined) {
    it(`is refused with ${s.error}`, () => {
      expect(run).toThrow(ReviewError)
      try {
        run()
      } catch (error) {
        expect((error as ReviewError).code).toBe(s.error)
      }
    })
  } else {
    it('changes the record as reviewed does', () => {
      expect(run()).toEqual(withCell(s.after as ResultRecord))
    })
  }

  it('leaves the record it was given as it was', () => {
    const before = structuredClone(record(s.of))
    try {
      run()
    } catch {
      // refused actions are covered above
    }
    expect(record(s.of)).toEqual(before)
  })
})
