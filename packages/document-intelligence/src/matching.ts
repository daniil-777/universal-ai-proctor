import type { ProcessGraph } from './workflow/index.js';

/** Use distinctive label words as visual search cues. A label match never proves completion. */
const stop = new Set('a an and as at be by for from in into is it of on or the then to with step stage action actions before after when if check verify inspect confirm'.split(' '));
const words = (text: string) => [...new Set(Array.from(text.toLowerCase().normalize('NFKC').matchAll(/[\p{L}\p{N}]+/gu), match=>match[0]).filter(w => w.length > 1 && !stop.has(w)))];

export function matchStageText(graph: ProcessGraph, visibleText: string): { stageId: string; matched: string[] } | null {
  const observed = new Set(words(visibleText));
  if (observed.size < 2) return null;
  const signatures = graph.stages.map(stage => ({ stage, tokens: words([stage.title, stage.row.actions, stage.row.criteria].join(' ')) }));
  const frequency = new Map<string, number>();
  for (const {tokens} of signatures) for (const word of tokens) frequency.set(word, (frequency.get(word) ?? 0) + 1);
  const candidates = signatures.map(({stage, tokens}) => {
    const matched = tokens.filter(word => observed.has(word));
    const distinctive = matched.filter(word => frequency.get(word) === 1);
    const score = matched.reduce((sum, word) => sum + 1 / frequency.get(word)!, 0);
    return { stageId: stage.id, matched, distinctive, score };
  }).filter(candidate => candidate.matched.length >= 2 && candidate.distinctive.length >= 1).sort((a,b) => b.score - a.score);
  const [best, runnerUp] = candidates;
  if (!best || (runnerUp && best.score < runnerUp.score + 1)) return null;
  return { stageId: best.stageId, matched: best.matched };
}
