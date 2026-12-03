import type { CascadeLevel, StageRun } from '@/api/types'

/**
 * The cascade level a stage run reports, when it reports one. The API has no level field on a stage run; a run
 * may carry it in its metrics (`metrics.level`). Without one the timeline shows no level badge.
 */
export function runLevel(run: StageRun): CascadeLevel | null {
  const level = run.metrics.level
  return typeof level === 'number' && Number.isInteger(level) && level >= 0 && level <= 5 ? (level as CascadeLevel) : null
}
