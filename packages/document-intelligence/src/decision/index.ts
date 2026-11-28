import { assessStageReadiness, type ProcessGraph } from '../workflow/index.js';
import { clauses, combineQueries, getStageIndex, makeQuery, rank } from './retrieval.ts';
import type { Ranked, StageIndex } from './retrieval.ts';

export interface VideoObservation {
  /** Text actually read from the current frame, for example by local OCR. */
  text: string;
  /** Optional description of the same instant from a local visual model. */
  caption?: string;
  seconds: number;
}
export interface VideoDecisionContext {
  previous?: {stageId: string; seconds: number};
  /** Operator-confirmed stage IDs. Scene recognition never changes this list. */
  completedIds?: string[];
}
export interface VideoStageDecision {
  stageId: string | null;
  /** Excerpts of the observation that supported the decision. */
  cue: string;
  reason: string;
  /** Retrieval scores in [0,1] for inspection. They are not probabilities. */
  candidates: {stageId: string; score: number}[];
  method: 'text' | 'vision' | 'combined' | 'abstain';
  /** A later visual reading may resolve missing or weak evidence. Contradictions must remain visible. */
  mayUseVisualEvidence?: boolean;
}

/** Named configurations permit exact ablations using the same ranking and decision logic. */
export interface DecisionOptions {
  fuzzy: boolean;
  temporal: boolean;
}
const defaults: DecisionOptions = {fuzzy: true, temporal: true};
const abstain = (reason: string, ranked: Ranked[] = [], mayUseVisualEvidence = false, cue = ''): VideoStageDecision =>
  ({stageId: null, method: 'abstain', cue, reason, candidates: candidates(ranked), mayUseVisualEvidence});

function candidates(ranked: Ranked[]) {
  return ranked.filter((r) => r.score > 0).slice(0, 5)
    .map(({id, score}) => ({stageId: id, score: Math.round(score * 1000) / 1000}));
}
function anchored(r: Ranked | undefined, minScore: number): r is Ranked {
  return !!r && !r.conflict && r.direct && r.matches.length >= 2 && r.distinct.length >= 1 &&
    r.mass >= 1.04 && r.score >= minScore;
}
function clearWinner(ranked: Ranked[], margin = .105, minScore = .54) {
  const best = ranked[0];
  return anchored(best, minScore) && best.score - (ranked[1]?.score ?? 0) >= margin ? best : undefined;
}
function readChannel(index: StageIndex, raw: string, fuzzy: boolean) {
  const fragments = clauses(raw).map((c) => ({
    ...c, ranked: c.kind === 'planned' ? [] : rank(index, makeQuery(index, c.text, fuzzy)),
  }));
  const positives = fragments.filter(c => c.kind === 'positive');
  const text = positives.map(c => c.text).join(' ');
  const ranked = positives.length === 1 ? positives[0].ranked : rank(index, makeQuery(index, text, fuzzy));
  return {text, query: makeQuery(index, text, fuzzy), ranked, fragments};
}
type Channel = ReturnType<typeof readChannel>;

function witnessedStages(channels: Channel[]) {
  const stageIds = new Set<string>();
  for (const channel of channels) {
    const signals = [channel.ranked, ...channel.fragments.filter(f => f.kind === 'positive').map(f => f.ranked)];
    for (const ranked of signals) {
      const winner = clearWinner(ranked);
      if (winner) stageIds.add(winner.id);
      // Two independent sets of signature terms in one caption can depict two
      // activities. Shared objects or one stray term cannot create a second scene.
      for (const r of ranked) if (anchored(r, .46) && r.titleAnchors.length >= 2 && r.mass >= 1.62) stageIds.add(r.id);
    }
  }
  return stageIds;
}
function contradicted(index: StageIndex, channels: Channel[], match: Ranked) {
  const stage = index.signatures.find(s => s.id === match.id)!;
  return channels.some((channel) => channel.fragments.some((clause) => {
    if (clause.kind !== 'negative') return false;
    const entry = clause.ranked.find(r => r.id === match.id)!;
    return !entry.conflict && entry.direct && entry.distinct.some(term =>
      stage.identity.has(term) || match.matches.includes(term));
  }));
}
function excerpt(channel: Channel, stageId: string) {
  const fragments = channel.fragments.filter(f => f.kind === 'positive').map(f =>
    ({text: f.text, rank: f.ranked.find(r => r.id === stageId)!}))
    .filter(f => f.rank.matches.length && !f.rank.conflict).sort((a, b) => b.rank.score - a.rank.score);
  return fragments[0]?.text.slice(0, 200) || '';
}
/** Deterministic, retrieval-only stage suggestion. Every accepted stage must have current frame evidence. */
export function decideVideoStage(graph: ProcessGraph, observation: VideoObservation,
  context: VideoDecisionContext = {}): VideoStageDecision {
  return decideWithOptions(graph, observation, context, defaults);
}

/** @internal Comparative evaluation entry point. Application callers use decideVideoStage. */
export function decideWithOptions(graph: ProcessGraph, observation: VideoObservation,
  context: VideoDecisionContext, options: DecisionOptions): VideoStageDecision {
  if (!Number.isFinite(observation.seconds) || observation.seconds < 0) return abstain('The frame time is invalid.');
  if (!graph.stages.length) return abstain('The guide contains no stages.');
  const index = getStageIndex(graph);
  const ocr = readChannel(index, observation.text || '', options.fuzzy);
  const vision = readChannel(index, observation.caption || '', false);
  const channels = [ocr, vision];
  if (!ocr.text && !vision.text) {
    const scoped = channels.some(c => c.fragments.length);
    return abstain(scoped ? 'The observation only describes absent, planned or past activity.' :
      'The frame contains no readable cue.', [], !scoped);
  }
  const ranked = !vision.text ? ocr.ranked : !ocr.text ? vision.ranked :
    rank(index, combineQueries(ocr.query, vision.query));
  const witnessed = witnessedStages(channels);
  if (witnessed.size > 1) return abstain('The current observation names multiple stages.', ranked);
  const previous = context.previous;
  const elapsed = previous ? observation.seconds - previous.seconds : 0;
  const continuous = options.temporal && previous && elapsed > 0 && elapsed <= 4 &&
    ranked[0]?.id === previous.stageId;
  const primary = clearWinner(ranked);
  // A short uninterrupted observation can retain a marginal lead with fresh
  // corroborating tokens. History never supplies a missing token or breaks a tie.
  const match = primary || (continuous ? clearWinner(ranked, .06, .51) : undefined);
  if (!match || (witnessed.size === 1 && !witnessed.has(match.id))) {
    // An explicit, closely tied pair cannot be overruled by a reference photo.
    const [best, rival] = ranked;
    const competing = best && rival && best.matches.length >= 2 && rival.matches.length >= 2 &&
      rival.score >= .46 && best.score - rival.score <= .06;
    const explicitConflict = !!best?.conflict || !!competing || (witnessed.size === 1 && !!match);
    const denied = channels.some(c => c.fragments.some(f => f.kind !== 'positive'));
    return abstain(explicitConflict ? 'A visible detail conflicts with the leading stage.' :
      'The frame lacks enough distinctive evidence for one stage.', ranked, !explicitConflict && !denied);
  }
  if (contradicted(index, channels, match)) return abstain('The observation explicitly negates a cue for this stage.', ranked);
  const stage = graph.stages.find(s => s.id === match.id)!;
  const hasChecks = stage.review || stage.conditions.length || stage.prerequisites.length ||
    graph.edges.some(edge => edge.to === stage.id && edge.kind !== 'sequence' && !edge.repeat);
  const readiness = hasChecks ? assessStageReadiness(graph, context.completedIds).find(s => s.stageId === stage.id) : undefined;
  if (readiness && readiness.status !== 'complete' && readiness.waitingFor.length && (!primary || match.score < .68))
    return abstain('The evidence is tentative and a required predecessor is unconfirmed.', ranked);
  const ocrCue = excerpt(ocr, match.id), visionCue = excerpt(vision, match.id);
  const corroborated = (channel: Channel) => {
    const r = channel.ranked.find(v => v.id === match.id);
    return r && !r.conflict && r.direct && r.distinct.length > 0 && r.mass >= .48;
  };
  const hasText = !!ocrCue && corroborated(ocr), hasVision = !!visionCue && corroborated(vision);
  const method = hasText && hasVision ? 'combined' : hasText ? 'text' : hasVision ? 'vision' : null;
  if (!method) return abstain('Neither source supplies a distinctive current cue.', ranked, true);
  const cue = [...new Set([hasText ? ocrCue : '', hasVision ? visionCue : ''].filter(Boolean))].join(' / ');
  const reason = ['Current evidence matches “' + stage.title + '”.'];
  if (!primary) reason.push('The preceding frame supports the same reading.');
  if (readiness && readiness.status !== 'ready' && readiness.status !== 'complete') reason.push(...readiness.reasons);
  return {stageId: match.id, cue, reason: reason.join(' '), candidates: candidates(ranked), method};
}

export { describeReferencePixels, matchReference } from './reference.ts';
export type { ReferenceSample, ReferenceMatch } from './reference.ts';
