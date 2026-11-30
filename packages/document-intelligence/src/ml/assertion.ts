/**
 * Layer 2b: Scope-Aware Bidirectional Assertion Status Classifier.
 *
 * Implements ConText / NegEx-inspired clause-scoped assertion classification over
 * four safety-critical procedural classes:
 *   - `PRESENT_MANDATORY`    : Affirmative directive, active requirement, or observed fact
 *   - `NEGATED_PROHIBITED`   : Explicit prohibition, contraindication, or confirmed absence
 *   - `CONDITIONAL_POSSIBLE` : Contingent guard, branch trigger, optionality, or uncertainty
 *   - `HISTORICAL_CONTEXT`   : Deprecated, superseded, past-tense, example, or background info
 *
 * Key properties:
 * 1. Contrastive clause splitting (`splitContrastiveClauses`) separates opposing directives
 *    in the same sentence (e.g., `"Do not apply heat directly; instead allow air drying"` ->
 *    Clause 1 `NEGATED_PROHIBITED` + Clause 2 `PRESENT_MANDATORY`).
 * 2. Pseudo-negation shielding masks phrases like `"not only"`, `"no later than"`,
 *    `"not less than"`, `"no more than"`, `"do not hesitate to"`, `"without fail"`,
 *    and `"No. 4"` BEFORE trigger scanning so they never induce false prohibitions.
 * 3. Double-negation polarity inversion resolves mandatory double-negatives (`"never fail to"`,
 *    `"do not omit"`, `"never skip"`, `"is not optional"`) cleanly to `PRESENT_MANDATORY`.
 * 4. Bidirectional pre-triggers (forward scope) and post-triggers (backward scope) with
 *    multilingual EN / DE / FR / IT / ES cue coverage matching Cueveris's 5 OCR languages.
 *
 * Pure ES2022 TypeScript — zero Node built-ins.
 */

/** Four-class procedural & clinical assertion status taxonomy. */
export type AssertionStatus =
  | 'PRESENT_MANDATORY'
  | 'NEGATED_PROHIBITED'
  | 'CONDITIONAL_POSSIBLE'
  | 'HISTORICAL_CONTEXT';

export type AssertionLanguage = 'eng' | 'deu' | 'fra' | 'ita' | 'spa';

/** Character span targeting a specific entity or phrase within a sentence. */
export interface AssertionTargetSpan {
  start: number;
  end: number;
}

/** Syntactic clause segment produced by `splitContrastiveClauses`. */
export interface ClauseSegment {
  text: string;
  /** Zero-based UTF-16 start offset inside the original sentence. */
  start: number;
  /** Zero-based UTF-16 exclusive end offset inside the original sentence. */
  end: number;
  /** Contrastive pivot that introduced this clause (e.g., `"instead"`, `"but"`, `"however"`). */
  contrastMarker?: string;
}

/** Classification result for an individual syntactic clause. */
export interface ClassifiedClause extends ClauseSegment {
  status: AssertionStatus;
  confidence: number;
  trigger?: string;
  triggerDirection?: 'pre' | 'post';
  scopeSpan?: [number, number];
  pseudoNegations: string[];
  doubleNegationResolved: boolean;
  reasonCodes: string[];
  language: AssertionLanguage;
}

/** Full assertion classification result for a sentence (and optional target span). */
export interface AssertionResult {
  status: AssertionStatus;
  confidence: number;
  trigger?: string;
  triggerDirection?: 'pre' | 'post';
  /** Character span `[start, end]` in original sentence covered by the winning trigger. */
  scopeSpan?: [number, number];
  clauseText: string;
  clauseSpan: [number, number];
  pseudoNegations: string[];
  doubleNegationResolved: boolean;
  reasonCodes: string[];
  language: AssertionLanguage;
  /** Per-clause classifications preserving separate polarities across contrastive splits. */
  clauses: ClassifiedClause[];
}

interface CueRule {
  pattern: RegExp;
  status: Exclude<AssertionStatus, 'PRESENT_MANDATORY'>;
  direction: 'pre' | 'post';
  weight: number;
  language: AssertionLanguage;
}

/* -------------------------------------------------------------------------- */
/* Pseudo-Negation & Double-Negation Masks (applied before cue scanning)      */
/* -------------------------------------------------------------------------- */

const PSEUDO_NEGATION_PATTERNS: readonly RegExp[] = [
  // English bound & rhetorical pseudo-negations
  /\bnot\s+only\b/giu,
  /\bno\s+later\s+than\b/giu,
  /\bnot\s+later\s+than\b/giu,
  /\bnot\s+less\s+than\b/giu,
  /\bno\s+less\s+than\b/giu,
  /\bno\s+more\s+than\b/giu,
  /\bnot\s+more\s+than\b/giu,
  /\bno\s+fewer\s+than\b/giu,
  /\bnot\s+fewer\s+than\b/giu,
  /\bno\s+greater\s+than\b/giu,
  /\bnot\s+greater\s+than\b/giu,
  /\bno\s+higher\s+than\b/giu,
  /\bno\s+lower\s+than\b/giu,
  /\b(?:do\s+not|don['’]t)\s+hesitate\s+to\b/giu,
  /\bwithout\s+fail\b/giu,
  /\bnot\s+infrequently\b/giu,
  /\bnot\s+uncommon\b/giu,
  // Abbreviation `No. 4` / `No. 12` ("Number") — never a negation
  /\bno\.\s*\d+\b/giu,
  // Multilingual pseudo-negations (DE, FR, IT, ES)
  /\bnicht\s+nur\b/giu,
  /\bnicht\s+(?:weniger|mehr|später)\s+als\b/giu,
  /\bnon\s+seulement\b/giu,
  /\bpas\s+(?:moins|plus)\s+de\b/giu,
  /\bnon\s+solo\b/giu,
  /\bnon\s+(?:meno|più)\s+di\b/giu,
  /\bno\s+solo\b/giu,
  /\bno\s+(?:menos|más)\s+de\b/giu,
];

const DOUBLE_NEGATION_PATTERNS: readonly RegExp[] = [
  // English mandatory double-negatives -> resolve to PRESENT_MANDATORY
  /\b(?:never|cannot|can['’]t|must\s+not|shall\s+not|do\s+not|don['’]t)\s+fail\s+to\b/giu,
  /\b(?:never|cannot|can['’]t|must\s+not|shall\s+not|do\s+not|don['’]t)\s+(?:omit|skip|neglect|forget)\b/giu,
  /\b(?:is|are)\s+not\s+optional\b/giu,
  /\bnot\s+optional\b/giu,
  // Multilingual mandatory double-negatives (DE, FR, IT, ES)
  /\b(?:niemals|nie|nicht)\s+(?:auslassen|überspringen|vergessen)\b/giu,
  /\bne\s+(?:jamais|pas)\s+(?:omettre|oublier|sauter)\b/giu,
  /\bnon\s+(?:saltare|omettere|dimenticare)(?:\s+mai)?\b/giu,
  /\b(?:nunca|no)\s+(?:omitir|omita|olvidar|olvide|salte|saltar)\b/giu,
];

/* -------------------------------------------------------------------------- */
/* Bidirectional Pre-Trigger & Post-Trigger Cue Lexicon (EN/DE/FR/IT/ES)      */
/* -------------------------------------------------------------------------- */

const CUE_RULES: readonly CueRule[] = [
  // --- NEGATED_PROHIBITED: Post-triggers (backward scope) ---
  {
    pattern:
      /\b(?:is|are)\s+(?:strictly\s+)?(?:prohibited|forbidden|contraindicated|disallowed|excluded|denied|absent|not\s+permitted|not\s+allowed|not\s+authorized|not\s+recommended|not\s+applicable)\b/giu,
    status: 'NEGATED_PROHIBITED',
    direction: 'post',
    weight: 0.96,
    language: 'eng',
  },
  {
    pattern:
      /\b(?:must|shall|should|may|can)\s+not\s+be\s+(?:reused|re-used|used|opened|heated|submerged|exceeded|applied|performed|mixed|discarded|touched|modified|bypassed|operated)\b/giu,
    status: 'NEGATED_PROHIBITED',
    direction: 'post',
    weight: 0.96,
    language: 'eng',
  },
  {
    pattern: /\b(?:must|shall|should)\s+not\s+be\b/giu,
    status: 'NEGATED_PROHIBITED',
    direction: 'post',
    weight: 0.92,
    language: 'eng',
  },
  {
    pattern: /\b(?:must|should|is|are|to)\s+be\s+avoided\b/giu,
    status: 'NEGATED_PROHIBITED',
    direction: 'post',
    weight: 0.93,
    language: 'eng',
  },
  {
    pattern: /\b(?:ruled\s+out|strictly\s+prohibited|strictly\s+forbidden|not\s+applicable|n\/a)\b/giu,
    status: 'NEGATED_PROHIBITED',
    direction: 'post',
    weight: 0.91,
    language: 'eng',
  },
  {
    pattern: /\b(?:is|are)\s+avoided\b|\babsent\b(?=\s*(?:[.,;!?]|$))/giu,
    status: 'NEGATED_PROHIBITED',
    direction: 'post',
    weight: 0.89,
    language: 'eng',
  },
  // DE / FR / IT / ES Post-triggers (NEGATED_PROHIBITED)
  {
    pattern:
      /\b(?:ist|sind)\s+(?:streng\s+)?(?:verboten|untersagt|kontraindiziert|nicht\s+zulässig|nicht\s+gestattet|nicht\s+zutreffend|abwesend)\b|\bdarf\s+nicht\s+wiederverwendet\s+werden\b|\bentfällt\b/giu,
    status: 'NEGATED_PROHIBITED',
    direction: 'post',
    weight: 0.94,
    language: 'deu',
  },
  {
    pattern:
      /\b(?:est|sont)\s+(?:strictement\s+)?(?:interdit(?:e|s|es)?|défendu(?:e|s|es)?|contre-indiqué(?:e|s|es)?|non\s+applicable|absent(?:e|s|es)?)\b|\bne\s+doit\s+pas\s+être\b/giu,
    status: 'NEGATED_PROHIBITED',
    direction: 'post',
    weight: 0.94,
    language: 'fra',
  },
  {
    pattern:
      /\b(?:è|sono)\s+(?:severamente\s+)?(?:vietat[oaie]|proibit[oaie]|controindicat[oaie]|non\s+applicabile|assent[ei])\b/giu,
    status: 'NEGATED_PROHIBITED',
    direction: 'post',
    weight: 0.94,
    language: 'ita',
  },
  {
    pattern:
      /\b(?:está|están)\s+(?:estrictamente\s+)?(?:prohibid[oa]s?|contraindicad[oa]s?|ausentes?)\b|\bno\s+aplicable\b/giu,
    status: 'NEGATED_PROHIBITED',
    direction: 'post',
    weight: 0.94,
    language: 'spa',
  },

  // --- NEGATED_PROHIBITED: Pre-triggers (forward scope) ---
  {
    pattern:
      /\b(?:do\s+not|don['’]t|does\s+not|doesn['’]t|must\s+not|mustn['’]t|shall\s+not|should\s+not|shouldn['’]t|cannot|can['’]t|may\s+not|never)\b/giu,
    status: 'NEGATED_PROHIBITED',
    direction: 'pre',
    weight: 0.96,
    language: 'eng',
  },
  {
    pattern:
      /\b(?:prohibited\s+from|forbidden\s+to|forbid(?:s|ding)?|prohibit(?:s|ed|ing)?|contraindicated(?:\s+for|\s+in)?|avoid(?:s|ing)?|refrain\s+from|not\s+permitted\s+to|not\s+allowed\s+to|not\s+authorized\s+to|discontinue|stop\s+work)\b/giu,
    status: 'NEGATED_PROHIBITED',
    direction: 'pre',
    weight: 0.94,
    language: 'eng',
  },
  {
    pattern: /\b(?:without|absence\s+of|lack\s+of|free\s+of|exempt\s+from|exclude(?:s|d)?|absent)\b/giu,
    status: 'NEGATED_PROHIBITED',
    direction: 'pre',
    weight: 0.88,
    language: 'eng',
  },
  {
    pattern: /\bno\b(?!\s*(?:(?:later|more|less|fewer|greater|higher|lower)\s+than|longer)\b)/giu,
    status: 'NEGATED_PROHIBITED',
    direction: 'pre',
    weight: 0.85,
    language: 'eng',
  },
  // DE / FR / IT / ES Pre-triggers (NEGATED_PROHIBITED)
  {
    pattern:
      /\b(?:darf\s+nicht|dürfen\s+nicht|soll\s+nicht|sollen\s+nicht|nicht|niemals|nie|verboten|untersagt|kontraindiziert|vermeiden|ohne|kein(?:e|en|er|es|em)?)\b/giu,
    status: 'NEGATED_PROHIBITED',
    direction: 'pre',
    weight: 0.92,
    language: 'deu',
  },
  {
    pattern:
      /\bne\s+[\p{L}'’-]+(?:\s+[\p{L}'’-]+)?\s+pas\b|\bn['’][\p{L}'’-]+\s+pas\b|\bne\s+(?:pas|jamais)\b|\b(?:jamais|interdit(?:e|s|es)?|défendu|contre-indiqué|éviter|évitez|sans|aucun(?:e)?)\b/giu,
    status: 'NEGATED_PROHIBITED',
    direction: 'pre',
    weight: 0.93,
    language: 'fra',
  },
  {
    pattern:
      /\b(?:non\s+deve|non\s+devono|non|mai|vietat[oaie]|proibit[oaie]|controindicat[oaie]|evitare|eviti|senza|nessun[oa]?)\b/giu,
    status: 'NEGATED_PROHIBITED',
    direction: 'pre',
    weight: 0.92,
    language: 'ita',
  },
  {
    pattern:
      /\b(?:no\s+debe(?:n)?|no\s+se\s+debe|no\s+reutilice|no\s+aplique|no\s+use|nunca|jamás|prohibid[oa]s?|contraindicad[oa]s?|evitar|evite|sin|ningún|ninguna)\b/giu,
    status: 'NEGATED_PROHIBITED',
    direction: 'pre',
    weight: 0.92,
    language: 'spa',
  },

  // --- HISTORICAL_CONTEXT: Post-triggers ---
  {
    pattern:
      /\b(?:is|are|was|were|has\s+been|have\s+been)\s+(?:deprecated|obsolete|superseded|replaced|discontinued|no\s+longer\s+(?:used|in\s+use|required|active|supported|applicable))\b|\bno\s+longer\s+(?:used|in\s+use|required|active|supported)\b|\bin\s+(?:previous|earlier)\s+(?:revision|version)s?\b/giu,
    status: 'HISTORICAL_CONTEXT',
    direction: 'post',
    weight: 0.93,
    language: 'eng',
  },

  // --- HISTORICAL_CONTEXT: Pre-triggers ---
  {
    pattern:
      /\b(?:previously|formerly|historically|in\s+the\s+past|prior\s+to\s+this\s+revision|in\s+(?:earlier|previous)\s+(?:version|revision)s?|in\s+v\d+(?:\.\d+)*|deprecated|obsolete|superseded|replaced\s+by|was\s+used|were\s+used|was\s+performed|were\s+performed|used\s+to|for\s+example|e\.g\.|background:|history:|legacy)\b/giu,
    status: 'HISTORICAL_CONTEXT',
    direction: 'pre',
    weight: 0.92,
    language: 'eng',
  },
  {
    pattern: /\b(?:zuvor|früher|historisch|veraltet|ersetzt\s+durch|zum\s+beispiel|z\.b\.)\b/giu,
    status: 'HISTORICAL_CONTEXT',
    direction: 'pre',
    weight: 0.90,
    language: 'deu',
  },
  {
    pattern: /\b(?:précédemment|auparavant|historiquement|obsolète|remplacé\s+par|par\s+exemple)\b/giu,
    status: 'HISTORICAL_CONTEXT',
    direction: 'pre',
    weight: 0.90,
    language: 'fra',
  },
  {
    pattern: /\b(?:precedentemente|in\s+passato|storicamente|obsoleto|sostituito\s+da|per\s+esempio)\b/giu,
    status: 'HISTORICAL_CONTEXT',
    direction: 'pre',
    weight: 0.90,
    language: 'ita',
  },
  {
    pattern: /\b(?:anteriormente|previamente|históricamente|obsoleto|reemplazado\s+por|por\s+ejemplo)\b/giu,
    status: 'HISTORICAL_CONTEXT',
    direction: 'pre',
    weight: 0.90,
    language: 'spa',
  },

  // --- CONDITIONAL_POSSIBLE: Post-triggers ---
  {
    pattern:
      /\b(?:is|are)\s+optional\b|\b(?:if\s+applicable|where\s+applicable|as\s+needed|if\s+needed|if\s+necessary|pending\s+confirmation|to\s+be\s+confirmed)\b/giu,
    status: 'CONDITIONAL_POSSIBLE',
    direction: 'post',
    weight: 0.89,
    language: 'eng',
  },

  // --- CONDITIONAL_POSSIBLE: Pre-triggers ---
  {
    pattern:
      /\b(?:only\s+if|provided\s+that|in\s+case\s+of|in\s+the\s+event\s+of|where\s+applicable|if\s+applicable|if\s+needed|if\s+necessary|if\s+required|if|unless|when|whenever|optionally|optional|may|might|could|possibly|possible|suspected|suspect|rule\s+out|evaluate\s+for|pending|potentially|contingent\s+on|depending\s+on)\b/giu,
    status: 'CONDITIONAL_POSSIBLE',
    direction: 'pre',
    weight: 0.88,
    language: 'eng',
  },
  {
    pattern:
      /\b(?:es\s+sei\s+denn|sofern|falls|wenn|optional|möglicherweise|verdacht\s+auf|gegebenenfalls|ggf\.)\b/giu,
    status: 'CONDITIONAL_POSSIBLE',
    direction: 'pre',
    weight: 0.88,
    language: 'deu',
  },
  {
    pattern:
      /\b(?:à\s+moins\s+que|le\s+cas\s+échéant|s['’]ils?|si|éventuellement|peut|pourrait|suspecté|optionnel)\b/giu,
    status: 'CONDITIONAL_POSSIBLE',
    direction: 'pre',
    weight: 0.87,
    language: 'fra',
  },
  {
    pattern:
      /\b(?:a\s+meno\s+che|qualora|se|eventualmente|opzionale|possibile|sospetto|può)\b/giu,
    status: 'CONDITIONAL_POSSIBLE',
    direction: 'pre',
    weight: 0.87,
    language: 'ita',
  },
  {
    pattern:
      /\b(?:a\s+menos\s+que|salvo\s+que|en\s+caso\s+de|opcionalmente|opcional|posible|sospecha\s+de|puede)\b/giu,
    status: 'CONDITIONAL_POSSIBLE',
    direction: 'pre',
    weight: 0.87,
    language: 'spa',
  },
];

/** Abbreviations whose trailing period must NOT trigger a clause split. */
const ABBREV_END_RE =
  /(?:^|[\s(])(?:e\.g|i\.e|dr|mr|ms|mrs|fig|tab|ref|rev|no|vol|min|sec|hr|hrs|approx|vs|etc|z\.b|ggf|bzw|usw|ca|st)$/iu;

/**
 * Contrastive / concessive pivot regexes across EN/DE/FR/IT/ES.
 * Splits opposing polarity clauses such as:
 *   `"Do not apply heat directly; instead allow air drying for 10 min"`
 *   `"Sterilize the sensor, but never submerge the cable"`
 */
const CONTRASTIVE_PIVOT_RE =
  /(?:[;,]\s*|\s+)(instead(?:\s+of)?|however|but|rather\s+than|on\s+the\s+contrary|whereas|except(?:\s+when|\s+if)?|otherwise|nevertheless|nonetheless|in\s+contrast|alternatively|stattdessen|jedoch|aber|hingegen|sondern|andernfalls|au\s+lieu\s+de|cependant|toutefois|mais|sinon|en\s+revanche|invece|tuttavia|altrimenti|bensì|en\s+cambio|en\s+su\s+lugar|sin\s+embargo|pero|de\s+lo\s+contrario|sino)\b/giu;

/**
 * Split a sentence into ordered syntactic clauses across strong punctuation
 * (`;`, `.`, `!`, `?` excluding decimals and abbreviations) and contrastive
 * pivots (`instead`, `but`, `however`, `whereas`, `stattdessen`, `cependant`, etc.),
 * preserving exact UTF-16 character spans.
 */
export function splitContrastiveClauses(sentence: string): ClauseSegment[] {
  if (!sentence || !sentence.trim()) return [];

  // Record split boundary offsets `[boundaryIndex, contrastMarker?]`.
  const boundaries: { index: number; marker?: string }[] = [];

  // 1. Strong sentence/clause punctuation boundaries: `;`, `!`, `?`, and non-abbrev/non-decimal `.`
  for (let i = 0; i < sentence.length; i++) {
    const ch = sentence[i];
    if (ch === ';' || ch === '!' || ch === '?') {
      boundaries.push({ index: i + 1 });
    } else if (ch === '.') {
      const prev = sentence[i - 1] ?? '';
      const next = sentence[i + 1] ?? '';
      // Do not split decimals (`3.5`), version numbers (`v1.0`), or abbreviations (`e.g.`, `No.`).
      if (/\d/u.test(prev) && /\d/u.test(next)) continue;
      if (ABBREV_END_RE.test(sentence.slice(Math.max(0, i - 12), i))) continue;
      if (next && !/\s/u.test(next)) continue;
      boundaries.push({ index: i + 1 });
    }
  }

  // 2. Contrastive pivot markers (start a new clause right at the pivot word).
  CONTRASTIVE_PIVOT_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = CONTRASTIVE_PIVOT_RE.exec(sentence)) !== null) {
    const full = match[0];
    const marker = match[1];
    const markerOffset = full.toLowerCase().lastIndexOf(marker.toLowerCase());
    const pivotStart = match.index + Math.max(0, markerOffset);
    // Avoid splitting `instead of X` when it is a prepositional modifier inside a short phrase
    // unless preceded by punctuation, while ALWAYS splitting standalone `instead`!
    if (/^instead\s+of$/iu.test(marker) && !/[;,]/u.test(full)) continue;
    boundaries.push({ index: pivotStart, marker: marker.toLowerCase() });
  }

  // Sort and deduplicate close/overlapping boundaries (keeping contrastMarker if present).
  boundaries.sort((a, b) => a.index - b.index);
  const merged: { index: number; marker?: string }[] = [];
  for (const b of boundaries) {
    if (b.index <= 0 || b.index >= sentence.length) continue;
    const prev = merged[merged.length - 1];
    if (prev && b.index - prev.index <= 2) {
      // e.g. `; instead` -> keep the `;` split point and attach `marker: 'instead'` to the next clause.
      if (b.marker && !prev.marker) {
        prev.index = b.index;
        prev.marker = b.marker;
      }
      continue;
    }
    merged.push({ ...b });
  }

  // Materialize trimmed clause segments with exact UTF-16 offsets.
  const segments: ClauseSegment[] = [];
  let cursor = 0;
  let pendingMarker: string | undefined;

  const pushSlice = (rawStart: number, rawEnd: number, marker?: string) => {
    let s = rawStart;
    let e = rawEnd;
    while (s < e && /[\s;]/u.test(sentence[s])) s++;
    while (e > s && /[\s;,]/u.test(sentence[e - 1])) e--;
    if (e <= s) return;
    segments.push({
      text: sentence.slice(s, e),
      start: s,
      end: e,
      ...(marker && { contrastMarker: marker }),
    });
  };

  for (const b of merged) {
    pushSlice(cursor, b.index, pendingMarker);
    cursor = b.index;
    pendingMarker = b.marker;
  }
  pushSlice(cursor, sentence.length, pendingMarker);

  return segments;
}

/**
 * Mask all occurrences of `patterns` in `text` by replacing matched substrings with
 * equal-length spaces so UTF-16 character offsets remain invariant.
 */
function maskPatterns(
  text: string,
  patterns: readonly RegExp[],
): { masked: string; matches: string[] } {
  const chars = text.split('');
  const matches: string[] = [];
  for (const pat of patterns) {
    const re = new RegExp(pat.source, pat.flags);
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      matches.push(m[0]);
      for (let i = m.index; i < m.index + m[0].length; i++) {
        chars[i] = ' ';
      }
      if (m[0].length === 0) re.lastIndex++;
    }
  }
  return { masked: chars.join(''), matches };
}

/**
 * Find the sub-clause boundary inside a single clause (typically `,` separating a
 * leading condition `"If pressure exceeds 5 bar,"` from the consequent `"do not open the valve"`).
 */
function computeTriggerScopeInClause(
  clauseText: string,
  matchStart: number,
  matchEnd: number,
  direction: 'pre' | 'post',
): [number, number] {
  if (direction === 'pre') {
    // Forward scope extends from trigger end to the first terminating comma/sub-clause break or clause end.
    let scopeEnd = clauseText.length;
    const commaIdx = clauseText.indexOf(',', matchEnd);
    if (commaIdx !== -1) {
      scopeEnd = commaIdx;
    }
    return [matchStart, scopeEnd];
  }
  // Post-trigger backward scope extends from nearest preceding comma (or clause start) to trigger end.
  let scopeStart = 0;
  const commaIdx = clauseText.lastIndexOf(',', matchStart);
  if (commaIdx !== -1) {
    scopeStart = commaIdx + 1;
    while (scopeStart < matchStart && /\s/u.test(clauseText[scopeStart])) scopeStart++;
  }
  return [scopeStart, matchEnd];
}

interface MatchedCue {
  status: Exclude<AssertionStatus, 'PRESENT_MANDATORY'>;
  direction: 'pre' | 'post';
  trigger: string;
  matchStart: number;
  matchEnd: number;
  scopeStart: number;
  scopeEnd: number;
  weight: number;
  language: AssertionLanguage;
}

const STATUS_PRIORITY: Readonly<Record<AssertionStatus, number>> = Object.freeze({
  NEGATED_PROHIBITED: 3,
  HISTORICAL_CONTEXT: 2,
  CONDITIONAL_POSSIBLE: 1,
  PRESENT_MANDATORY: 0,
});

/** Classify one syntactic clause, optionally scoped to a relative `[targetStart, targetEnd]` span. */
function classifySingleClause(
  clause: ClauseSegment,
  relTarget?: AssertionTargetSpan,
): ClassifiedClause {
  const reasonCodes: string[] = [];

  // Step 1: Mask pseudo-negations so bounds/idioms never fire false prohibitions.
  const pseudo = maskPatterns(clause.text, PSEUDO_NEGATION_PATTERNS);
  if (pseudo.matches.length > 0) {
    reasonCodes.push('PSEUDO_NEGATION_SHIELDED');
  }

  // Step 2: Mask & record mandatory double-negations (`never fail to`, `do not omit`, `not optional`).
  const dbl = maskPatterns(pseudo.masked, DOUBLE_NEGATION_PATTERNS);
  const doubleNegationResolved = dbl.matches.length > 0;
  if (doubleNegationResolved) {
    reasonCodes.push('DOUBLE_NEGATION_RESOLVED');
  }

  const scanText = dbl.masked;

  // Step 3: Collect all bidirectional cue matches inside the masked clause.
  const cues: MatchedCue[] = [];
  for (const rule of CUE_RULES) {
    const re = new RegExp(rule.pattern.source, rule.pattern.flags);
    let m: RegExpExecArray | null;
    while ((m = re.exec(scanText)) !== null) {
      const matchStart = m.index;
      const matchEnd = m.index + m[0].length;
      const [scopeStart, scopeEnd] = computeTriggerScopeInClause(
        clause.text,
        matchStart,
        matchEnd,
        rule.direction,
      );
      cues.push({
        status: rule.status,
        direction: rule.direction,
        trigger: clause.text.slice(matchStart, matchEnd).trim(),
        matchStart,
        matchEnd,
        scopeStart,
        scopeEnd,
        weight: rule.weight,
        language: rule.language,
      });
      if (m[0].length === 0) re.lastIndex++;
    }
  }

  // Step 4: Filter cues covering the target span (or full clause when no target span is specified).
  let applicable = cues;
  if (relTarget) {
    const tMid = (relTarget.start + relTarget.end) * 0.5;
    applicable = cues.filter((c) => {
      // Cue covers target if target overlaps `[scopeStart, scopeEnd]` OR cue is directly inside target.
      const overlapsScope = relTarget.start < c.scopeEnd && relTarget.end > c.scopeStart;
      if (!overlapsScope) return false;
      // For pre-trigger, cue must start at or before target center; for post-trigger, end at or after target start.
      if (c.direction === 'pre') return c.matchStart <= tMid;
      return c.matchEnd >= relTarget.start;
    });
  }

  if (applicable.length === 0) {
    return {
      ...clause,
      status: 'PRESENT_MANDATORY',
      confidence: doubleNegationResolved ? 0.91 : pseudo.matches.length > 0 ? 0.90 : 0.88,
      pseudoNegations: pseudo.matches,
      doubleNegationResolved,
      reasonCodes: reasonCodes.length > 0 ? reasonCodes : ['AFFIRMATIVE_DEFAULT'],
      language: 'eng',
    };
  }

  // Step 5: Resolve winning cue.
  // When targeting a specific span, prefer the closest covering trigger; break ties by safety priority
  // (NEGATED_PROHIBITED > HISTORICAL_CONTEXT > CONDITIONAL_POSSIBLE) and cue weight.
  // When classifying a whole clause (e.g., `"If pressure > 5 bar, do not open the valve"`),
  // a prohibition in the main directive takes precedence over an outer condition guard!
  let winner = applicable[0];
  let bestScore = -Infinity;

  for (const c of applicable) {
    let score = STATUS_PRIORITY[c.status] * 10 + c.weight * 2;
    if (relTarget) {
      const dist =
        c.direction === 'pre'
          ? Math.max(0, relTarget.start - c.matchEnd)
          : Math.max(0, c.matchStart - relTarget.end);
      // Tighter proximity to target strongly prefers the locally scoping trigger.
      score += 8 / (1 + dist / 12);
    } else {
      // On whole-clause classification, explicit post-triggers and safety prohibitions outrank weak modals.
      if (c.direction === 'post') score += 1.0;
    }
    if (score > bestScore) {
      bestScore = score;
      winner = c;
    }
  }

  reasonCodes.push(`${winner.status}_${winner.direction.toUpperCase()}_TRIGGER`);

  return {
    ...clause,
    status: winner.status,
    confidence: winner.weight,
    trigger: winner.trigger,
    triggerDirection: winner.direction,
    scopeSpan: [clause.start + winner.scopeStart, clause.start + winner.scopeEnd],
    pseudoNegations: pseudo.matches,
    doubleNegationResolved,
    reasonCodes,
    language: winner.language,
  };
}

/** Resolve an optional target specification (UTF-16 span or substring) within `sentence`. */
function resolveTargetSpan(
  sentence: string,
  targetSpan?: AssertionTargetSpan | string,
): AssertionTargetSpan | undefined {
  if (!targetSpan) return undefined;
  if (typeof targetSpan === 'string') {
    const trimmed = targetSpan.trim();
    if (!trimmed) return undefined;
    const idx = sentence.toLowerCase().indexOf(trimmed.toLowerCase());
    if (idx === -1) return undefined;
    return { start: idx, end: idx + trimmed.length };
  }
  const start = Math.max(0, Math.min(sentence.length, targetSpan.start));
  const end = Math.max(start, Math.min(sentence.length, targetSpan.end));
  return end > start ? { start, end } : undefined;
}

/**
 * Classify the assertion status of a sentence (or a specific target phrase/span inside it)
 * across `PRESENT_MANDATORY`, `NEGATED_PROHIBITED`, `CONDITIONAL_POSSIBLE`, and
 * `HISTORICAL_CONTEXT`.
 *
 * When a sentence contains contrastive clauses (e.g., `"Do not apply heat directly;
 * instead allow air drying for 10 min"`), `result.clauses` preserves each clause's
 * independent polarity so downstream extractors can route prohibitions to the hazard
 * register while retaining affirmative alternatives as active procedure steps!
 */
export function classifyAssertion(
  sentence: string,
  targetSpan?: AssertionTargetSpan | string,
): AssertionResult {
  const segments = splitContrastiveClauses(sentence);
  if (segments.length === 0) {
    return {
      status: 'PRESENT_MANDATORY',
      confidence: 0.5,
      clauseText: '',
      clauseSpan: [0, 0],
      pseudoNegations: [],
      doubleNegationResolved: false,
      reasonCodes: ['EMPTY_INPUT'],
      language: 'eng',
      clauses: [],
    };
  }

  const resolvedTarget = resolveTargetSpan(sentence, targetSpan);

  // Classify every clause individually (scoping the owning clause to `resolvedTarget` if given).
  let targetClauseIndex = -1;
  const classified: ClassifiedClause[] = segments.map((seg, idx) => {
    if (resolvedTarget && resolvedTarget.start < seg.end && resolvedTarget.end > seg.start) {
      if (targetClauseIndex === -1) targetClauseIndex = idx;
      const rel: AssertionTargetSpan = {
        start: Math.max(0, resolvedTarget.start - seg.start),
        end: Math.min(seg.text.length, resolvedTarget.end - seg.start),
      };
      return classifySingleClause(seg, rel);
    }
    return classifySingleClause(seg);
  });

  // Select the primary clause: owning clause when a target span was supplied, otherwise
  // the highest-priority clause (ensuring prohibitions are never silently swallowed).
  let primary: ClassifiedClause;
  if (targetClauseIndex !== -1) {
    primary = classified[targetClauseIndex];
  } else {
    primary = classified[0];
    for (let i = 1; i < classified.length; i++) {
      const cand = classified[i];
      if (
        STATUS_PRIORITY[cand.status] > STATUS_PRIORITY[primary.status] ||
        (STATUS_PRIORITY[cand.status] === STATUS_PRIORITY[primary.status] &&
          cand.confidence > primary.confidence)
      ) {
        primary = cand;
      }
    }
  }

  return {
    status: primary.status,
    confidence: primary.confidence,
    ...(primary.trigger && { trigger: primary.trigger }),
    ...(primary.triggerDirection && { triggerDirection: primary.triggerDirection }),
    ...(primary.scopeSpan && { scopeSpan: primary.scopeSpan }),
    clauseText: primary.text,
    clauseSpan: [primary.start, primary.end],
    pseudoNegations: primary.pseudoNegations,
    doubleNegationResolved: primary.doubleNegationResolved,
    reasonCodes: primary.reasonCodes,
    language: primary.language,
    clauses: classified,
  };
}

/** Alias matching blueprint Section 5.1 naming (`classifyAssertionStatus`). */
export const classifyAssertionStatus = classifyAssertion;
