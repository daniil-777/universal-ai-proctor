import type { ProcessGraph, ProcessStage } from '../workflow/index.js';

/** Lexical retrieval for short observations against the fields of one guide. */
const stopWords = new Set((
  'a an and any are as at be been being both by can could did do does for from had has have he her here him his how i in into is it its of on or our out she that the their them then there these they this those to two was we were with without you your ' +
  'across action activity appears area camera clearly current during equipment figure following frame hands hand image instruction object observation observed observe operator person photograph picture procedure process scene screen shows showing stage stages station step steps technician tool using verify video view visible visually work working worker'
).split(' '));

// Opposing identity markers can disambiguate near-identical workcards. Both
// members may legitimately appear in a stage such as “connect inlet and outlet”.
const contrasts = [
  ['red', 'blue', 'green', 'amber', 'yellow', 'purple', 'orange', 'white', 'black', 'cyan', 'magenta'],
  ['left', 'right'], ['clockwise', 'counterclockwise'], ['upper', 'lower'], ['inlet', 'outlet'],
  ['attach', 'detach'], ['open', 'close'], ['lock', 'unlock'], ['load', 'unload'], ['cover', 'uncover'],
  ['connect', 'disconnect'], ['enable', 'disable'], ['raise', 'lower'], ['increase', 'decrease'],
];
const spatial = new Set('top bottom left right side upper lower middle center centre near next front back'.split(' '));
const inflections: Record<string, string> = {
  attached: 'attach', attaching: 'attach', detached: 'detach', detaching: 'detach',
  scanning: 'scan', scanned: 'scan', scans: 'scan', placing: 'place', placed: 'place', closed: 'close', closing: 'close',
  opened: 'open', opening: 'open', tightening: 'tighten', tightened: 'tighten', calibrated: 'calibrate', calibrating: 'calibrate',
  labelled: 'label', labeled: 'label', labelling: 'label', labeling: 'label', applying: 'apply', applied: 'apply',
  aligned: 'align', aligning: 'align', weighing: 'weigh', weighed: 'weigh', printed: 'print', printing: 'print',
  mixing: 'mix', mixed: 'mix', boxes: 'box', lenses: 'lens', capped: 'cap', capping: 'cap',
};
function stem(word: string) {
  if (/\d/u.test(word)) return word;
  if (Object.hasOwn(inflections, word)) return inflections[word];
  if (word.length > 5 && word.endsWith('ies')) return word.slice(0, -3) + 'y';
  if (word.length > 4 && word.endsWith('s') && !/(?:ss|us|is)$/u.test(word)) return word.slice(0, -1);
  return word;
}
export function terms(text: string): string[] {
  // A camera framing such as “close-up” is one view descriptor, never two
  // independent positive terms for a process action. Preserve “close the case”.
  const normalized = text.slice(0, 20000).normalize('NFKC').toLowerCase()
    .replace(/\b(?:close[-–‐‑]up|close up(?=\s+(?:of|view|shot|image|frame)))\b/gu, ' ');
  const words = normalized.match(/[\p{L}\p{N}]+/gu) || [];
  const tokens = new Set<string>();
  for (const word of words) {
    if (word.length > 40 || (word.length === 1 && !/\d/u.test(word)) || stopWords.has(word)) continue;
    tokens.add(stem(word));
    if (tokens.size === 240) break;
  }
  return [...tokens];
}
export type Clause = {text: string; kind: 'positive' | 'negative' | 'planned'};
const denied = /\b(?:no|not|never|missing|absent|without|cannot|can't|isn't|aren't|didn't|hasn't|haven't|won't|couldn't|unreadable|unavailable)\b/iu;
const nonCurrent = /(?:^|\b)(?:next(?:\s+(?:step|stage))?\s*[:—–-]|next we|^next\s|previously|previous (?:step|stage|frame)|earlier (?:frames?|images?)|historical (?:frames?|captions?)|will\s|going to|waiting (?:to|for)|before\s|plan(?:ned)? to|should\s|must\s|if\s|until\s)/iu;
export function clauses(raw: string): Clause[] {
  // Keep a colon inside each scope, so “Next: Attach label” is one future clause.
  const sentences = raw.slice(0, 8000).replace(/[’‘]/gu, "'").match(/[^\n|•;.!?]+[.!?]?/gu) || [];
  const result: Clause[] = [];
  for (const sentence of sentences) {
    const uncertain = /\?\s*$|^\s*(?:if|when|unless|before|until|once)\b|\b(?:might|perhaps|possibly|unclear|could be|may be)\b/iu.test(sentence);
    const parts = sentence.replace(/[.!?]\s*$/u, '').split(/,\s*|\b(?:but|whereas|while|and then)\b|\s+(?=before\b|without\b)/iu);
    for (const part of parts) {
      const text = part.trim();
      if (text) result.push({text, kind: denied.test(text) ? 'negative' : uncertain || nonCurrent.test(text) ? 'planned' : 'positive'});
      if (result.length >= 48) return result;
    }
  }
  return result;
}
function ngrams(word: string) {
  const padded = '^' + word + '$';
  const features = new Set<string>();
  for (const width of [2, 3]) {
    for (let i = 0; i <= padded.length - width; i++) features.add(padded.slice(i, i + width));
  }
  return features;
}
/** At most one insertion, deletion, substitution or adjacent transposition. */
function singleEdit(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (i === a.length) return true;
  if (a.length !== b.length) return a.length < b.length ? a.slice(i) === b.slice(i + 1) : a.slice(i + 1) === b.slice(i);
  return a.slice(i + 1) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}

type Signature = {id: string; weights: Map<string, number>; identity: Set<string>; values: string[]};
export interface StageIndex {
  signatures: Signature[];
  idf: Map<string, number>;
  df: Map<string, number>;
  postings: Map<string, Set<string>>;
  grams: Map<string, Set<string>>;
}
const cache = new WeakMap<ProcessGraph, StageIndex>();
const fieldWeights = [1, .92, .83, .48, .42];
const fields = (s: ProcessStage) => [s.title, s.row.criteria, s.row.actions, s.row.instruments, s.row.objective];

export function getStageIndex(graph: ProcessGraph): StageIndex {
  const previous = cache.get(graph);
  if (previous && graph.stages.length === previous.signatures.length && graph.stages.every((stage, i) =>
    stage.id === previous.signatures[i].id && fields(stage).every((v, j) => v === previous.signatures[i].values[j]))) return previous;

  const df = new Map<string, number>();
  const signatures = graph.stages.map(stage => {
    const values = fields(stage);
    const weights = new Map<string, number>();
    values.forEach((raw, i) => {
      // Field frequency is capped. A copied criterion or a suggested timestamp
      // must never act as another witness to a stage.
      const content = (raw || '').replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/gu, ' ');
      for (const clause of clauses(content)) {
        if (clause.kind !== 'positive') continue;
        for (const token of terms(clause.text)) weights.set(token, Math.max(weights.get(token) || 0, fieldWeights[i]));
      }
    });
    for (const token of weights.keys()) df.set(token, (df.get(token) || 0) + 1);
    return {id: stage.id, weights, identity: new Set(terms(stage.title)), values};
  });
  const count = signatures.length;
  const maxIdf = Math.log1p((count - .5) / 1.5);
  const idf = new Map<string, number>();
  const postings = new Map<string, Set<string>>();
  const grams = new Map<string, Set<string>>();
  for (const [token, frequency] of df) {
    idf.set(token, Math.log1p((count - frequency + .5) / (frequency + .5)) / maxIdf);
    if (token.length < 4 || /\d/u.test(token)) continue;
    const features = ngrams(token);
    grams.set(token, features);
    for (const feature of features) {
      if (!postings.has(feature)) postings.set(feature, new Set());
      postings.get(feature)!.add(token);
    }
  }
  const index = {signatures, idf, df, postings, grams};
  cache.set(graph, index);
  return index;
}

type Hit = {token: string; similarity: number};
const glyphs: Record<string, string[]> = {'0': ['o'], '1': ['i', 'l'], '5': ['s'], '8': ['b']};
function lookup(index: StageIndex, token: string, fuzzy: boolean): Hit | undefined {
  if (index.df.has(token)) return {token, similarity: 1};
  if (!fuzzy || token.length < 4) return;
  if (/\d/u.test(token)) {
    // Never change a part number into another part number. One embedded OCR
    // digit may resolve to exactly one ordinary word known to this guide.
    const digits = token.match(/\d/gu)!;
    if (digits.length !== 1) return;
    const alternatives = (glyphs[digits[0]] || []).map(char => token.replace(digits[0], char))
      .filter(word => index.df.has(word));
    return alternatives.length === 1 ? {token: alternatives[0], similarity: .84} : undefined;
  }
  const features = ngrams(token);
  const overlaps = new Map<string, number>();
  for (const feature of features) {
    for (const candidate of index.postings.get(feature) || []) {
      if (Math.abs(candidate.length - token.length) <= 1) overlaps.set(candidate, (overlaps.get(candidate) || 0) + 1);
    }
  }
  let first: Hit | undefined;
  let second = 0;
  for (const [candidate, overlap] of overlaps) {
    const dice = 2 * overlap / (features.size + index.grams.get(candidate)!.size);
    if (dice < (token.length === 4 ? .2 : .5) || !singleEdit(token, candidate)) continue;
    if (!first || dice > first.similarity) {
      second = first?.similarity || 0;
      first = {token: candidate, similarity: dice};
    } else second = Math.max(second, dice);
  }
  return first && first.similarity - second > .08 ? {token: first.token, similarity: .72 + .19 * first.similarity} : undefined;
}

export interface Ranked {
  id: string; score: number; mass: number; matches: string[]; distinct: string[];
  titleAnchors: string[]; direct: boolean; conflict: boolean;
}
export interface Query {words: string[]; hits: Map<string, number>; unknown: Set<string>}
export function makeQuery(index: StageIndex, text: string, fuzzy: boolean): Query {
  const words = terms(text).slice(0, 96);
  const hits = new Map<string, number>();
  const unknown = new Set<string>();
  for (const token of words) {
    const hit = lookup(index, token, fuzzy);
    if (hit) hits.set(hit.token, Math.max(hits.get(hit.token) || 0, hit.similarity));
    else unknown.add(token);
  }
  return {words, hits, unknown};
}
export function combineQueries(a: Query, b: Query): Query {
  const hits = new Map(a.hits);
  for (const [word, weight] of b.hits) hits.set(word, Math.max(hits.get(word) || 0, weight));
  // An unrelated OCR region cannot dilute a grounded caption. Keep its raw
  // words for explicit color/identifier conflict checks.
  const unknown = new Set([...(a.hits.size ? a.unknown : []), ...(b.hits.size ? b.unknown : [])]);
  return {words: [...new Set([...a.words, ...b.words])], hits, unknown};
}
function contradicts(signature: Signature, query: Query) {
  const observed = new Set([...query.words, ...query.hits.keys()]);
  for (const family of contrasts) {
    const named = family.filter(word => signature.identity.has(word));
    if (named.length && !named.some(word => observed.has(word)) && family.some(word => observed.has(word))) return true;
  }
  const codes = [...signature.identity].filter(word => /\d/u.test(word));
  return codes.some(code => !observed.has(code) && query.words.some(word => word !== code && /\d/u.test(word) &&
    word.replace(/\d+/gu, '#') === code.replace(/\d+/gu, '#')));
}
export function rank(index: StageIndex, query: Query): Ranked[] {
  const possible = [...query.hits.keys()].reduce((n, word) => n + (index.idf.get(word) || 0), 0) +
    Math.min(query.unknown.size, 14) * .32;
  return index.signatures.map(stage => {
    const matches: string[] = [], distinct: string[] = [], titleAnchors: string[] = [];
    let mass = 0;
    let directDistinct = 0;
    for (const [term, similarity] of query.hits) {
      const weight = stage.weights.get(term);
      if (!weight) continue;
      matches.push(term);
      if (index.df.get(term)! <= Math.max(1, Math.floor(index.signatures.length / 4))) {
        distinct.push(term);
        if (!spatial.has(term) && weight >= .8) directDistinct++;
        if (!spatial.has(term) && stage.identity.has(term)) titleAnchors.push(term);
      }
      mass += weight * index.idf.get(term)! * similarity;
    }
    // A distinct title anchor or two independent action/criterion anchors avoid
    // guessing a step from incidental field text such as “right side”.
    const direct = titleAnchors.length > 0 || directDistinct >= 2;
    const coverage = possible ? mass / possible : 0;
    const score = mass ? Math.min(1, .56 * coverage + .44 * (1 - Math.exp(-.9 * mass))) : 0;
    return {id: stage.id, score, mass, matches, distinct, titleAnchors, direct, conflict: contradicts(stage, query)};
  }).sort((a, b) => b.score - a.score);
}
