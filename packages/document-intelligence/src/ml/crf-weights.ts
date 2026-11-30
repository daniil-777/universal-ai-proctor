/**
 * Layer 2a: Procedural BIO Linear-Chain CRF Tagset, Structural BIO Mask,
 * Feature Templates, and Deterministic Calibrated Parameters.
 *
 * Implements the 15-state BIO tagset over 7 procedural/compliance entity classes:
 *   O, ACTION, ACTOR, OBJECT_TOOL, CONDITION, METRIC_TIME,
 *   HAZARD_PROHIBITION, CRITERION.
 *
 * Pure ES2022 TypeScript — zero external/Node dependencies.
 */

/** Canonical 15-state BIO tagset for procedural, clinical, and industrial SOP documents. */
export const CRF_TAGS = [
  'O',
  'B-ACTION',
  'I-ACTION',
  'B-ACTOR',
  'I-ACTOR',
  'B-OBJECT_TOOL',
  'I-OBJECT_TOOL',
  'B-CONDITION',
  'I-CONDITION',
  'B-METRIC_TIME',
  'I-METRIC_TIME',
  'B-HAZARD_PROHIBITION',
  'I-HAZARD_PROHIBITION',
  'B-CRITERION',
  'I-CRITERION',
] as const;

export type CrfTag = (typeof CRF_TAGS)[number];

export type CrfEntityLabel =
  | 'ACTION'
  | 'ACTOR'
  | 'OBJECT_TOOL'
  | 'CONDITION'
  | 'METRIC_TIME'
  | 'HAZARD_PROHIBITION'
  | 'CRITERION';

export const CRF_NUM_TAGS = CRF_TAGS.length; // 15

export const CRF_ENTITY_LABELS: readonly CrfEntityLabel[] = [
  'ACTION',
  'ACTOR',
  'OBJECT_TOOL',
  'CONDITION',
  'METRIC_TIME',
  'HAZARD_PROHIBITION',
  'CRITERION',
] as const;

/** Map from BIO tag string to integer state id in [0, 14]. */
export const CRF_TAG_INDEX: Readonly<Record<CrfTag, number>> = Object.freeze({
  O: 0,
  'B-ACTION': 1,
  'I-ACTION': 2,
  'B-ACTOR': 3,
  'I-ACTOR': 4,
  'B-OBJECT_TOOL': 5,
  'I-OBJECT_TOOL': 6,
  'B-CONDITION': 7,
  'I-CONDITION': 8,
  'B-METRIC_TIME': 9,
  'I-METRIC_TIME': 10,
  'B-HAZARD_PROHIBITION': 11,
  'I-HAZARD_PROHIBITION': 12,
  'B-CRITERION': 13,
  'I-CRITERION': 14,
});

/** Map from entity label to its `[B-label, I-label]` tag indices. */
export const CRF_LABEL_INDICES: Readonly<Record<CrfEntityLabel, readonly [number, number]>> =
  Object.freeze({
    ACTION: [1, 2],
    ACTOR: [3, 4],
    OBJECT_TOOL: [5, 6],
    CONDITION: [7, 8],
    METRIC_TIME: [9, 10],
    HAZARD_PROHIBITION: [11, 12],
    CRITERION: [13, 14],
  });

/** Optional layout context passed from Layer 1 spatial zoning into CRF emissions. */
export type CrfLayoutZone =
  | 'body'
  | 'heading'
  | 'list'
  | 'table'
  | 'callout-warning'
  | 'caption'
  | 'sidebar';

/** Token with exact UTF-16 character span inside its source text. */
export interface CrfToken {
  text: string;
  lower: string;
  start: number;
  end: number;
}

/**
 * Full parameterized Linear-Chain CRF model representation.
 * `transitions` is flattened row-major `[prev * S + next]` of length `S * S`.
 */
export interface LinearChainCrfModel {
  readonly tags: readonly CrfTag[];
  readonly numTags: number;
  readonly startTransitions: Float64Array;
  readonly endTransitions: Float64Array;
  readonly transitions: Float64Array;
  readonly emissionBias: Float64Array;
  /** Sparse feature weights: `featureKey -> Float64Array` of length `numTags`. */
  readonly featureWeights: Map<string, Float64Array>;
}

/** Return true iff `tagId` is an `I-*` continuation state. */
export function isInsideTag(tagId: number): boolean {
  return tagId > 0 && tagId % 2 === 0;
}

/** Return true iff `tagId` is a `B-*` entity-start state. */
export function isBeginTag(tagId: number): boolean {
  return tagId > 0 && tagId % 2 === 1;
}

/** Extract the entity label for a non-`O` tag id, or `null` for `O`. */
export function tagIdToLabel(tagId: number): CrfEntityLabel | null {
  if (tagId <= 0 || tagId >= CRF_NUM_TAGS) return null;
  const idx = Math.floor((tagId - 1) / 2);
  return CRF_ENTITY_LABELS[idx] ?? null;
}

/**
 * Structural BIO validity predicate for the initial token (`START -> tag`).
 * No sequence may begin with an `I-*` tag.
 */
export function isValidBioStart(tagId: number): boolean {
  return tagId >= 0 && tagId < CRF_NUM_TAGS && !isInsideTag(tagId);
}

/**
 * Structural BIO validity predicate for a consecutive transition (`prev -> next`).
 * `I-X` may ONLY follow `B-X` (`next - 1`) or `I-X` (`next`).
 * Transitions `O -> I-*`, `B-X -> I-Y`, and `I-X -> I-Y` (X != Y) are forbidden.
 */
export function isValidBioTransition(prevTag: number, nextTag: number): boolean {
  if (prevTag < 0 || prevTag >= CRF_NUM_TAGS || nextTag < 0 || nextTag >= CRF_NUM_TAGS) {
    return false;
  }
  if (!isInsideTag(nextTag)) return true;
  return prevTag === nextTag - 1 || prevTag === nextTag;
}

/**
 * Enforce hard `-Infinity` BIO constraints directly on a transition matrix and
 * start-transition vector so Viterbi and Forward-Backward mathematically guarantee
 * 0% invalid BIO sequences regardless of emission scores.
 */
export function applyBioTransitionMask(
  transitions: Float64Array,
  startTransitions: Float64Array,
): void {
  const S = CRF_NUM_TAGS;
  for (let s = 0; s < S; s++) {
    if (!isValidBioStart(s)) {
      startTransitions[s] = -Infinity;
    }
    for (let next = 0; next < S; next++) {
      if (!isValidBioTransition(s, next)) {
        transitions[s * S + next] = -Infinity;
      }
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Domain Lexicons for Procedural, Clinical, Industrial & QA SOP Extraction   */
/* -------------------------------------------------------------------------- */

const ACTION_VERBS = new Set<string>([
  'activate', 'adjust', 'align', 'allow', 'apply', 'assemble', 'attach', 'autoclave',
  'bleed', 'calibrate', 'cap', 'centrifuge', 'charge', 'check', 'clamp', 'clean',
  'clear', 'click', 'close', 'coat', 'collect', 'complete', 'compress', 'confirm',
  'connect', 'cool', 'cover', 'cut', 'deactivate', 'decontaminate', 'depress',
  'detach', 'dilute', 'discard', 'disconnect', 'disinfect', 'dispense', 'dispose',
  'document', 'drain', 'draw', 'dry', 'eject', 'enable', 'engage', 'ensure', 'enter',
  'evacuate', 'examine', 'execute', 'extract', 'fasten', 'feed', 'fill', 'filter',
  'fit', 'fix', 'flush', 'grasp', 'grind', 'handle', 'heat', 'hold', 'immerse',
  'incubate', 'inflate', 'initialize', 'inject', 'insert', 'inspect', 'install',
  'invert', 'isolate', 'label', 'latch', 'lift', 'load', 'locate', 'lock', 'log',
  'loosen', 'lower', 'lubricate', 'maintain', 'mark', 'measure', 'mix', 'monitor',
  'mount', 'move', 'neutralize', 'notify', 'observe', 'obtain', 'open', 'operate',
  'orient', 'pack', 'peel', 'perform', 'pipette', 'place', 'plug', 'polish',
  'position', 'pour', 'power', 'preheat', 'prepare', 'press', 'prime', 'print',
  'proceed', 'pull', 'pump', 'purge', 'push', 'raise', 'read', 'reattach',
  'recalibrate', 'record', 'reinstall', 'release', 'remove', 'repeat', 'replace',
  'report', 'reposition', 'reset', 'restart', 'retrieve', 'return', 'review',
  'rinse', 'rotate', 'route', 'run', 'sample', 'sanitize', 'scan', 'screw', 'scrub',
  'seal', 'seat', 'secure', 'select', 'separate', 'set', 'shake', 'shut', 'sign',
  'slide', 'snap', 'soak', 'sort', 'spray', 'start', 'sterilize', 'stir', 'stop',
  'store', 'submerge', 'supply', 'swab', 'swap', 'switch', 'tag', 'tare', 'test',
  'thaw', 'thread', 'tighten', 'tilt', 'time', 'toggle', 'torque', 'transfer',
  'trigger', 'trim', 'turn', 'uncap', 'unclamp', 'unplug', 'unlock', 'unscrew',
  'update', 'upload', 'use', 'validate', 'vent', 'verify', 'wait', 'warm', 'wash',
  'wear', 'weigh', 'wipe', 'withdraw', 'wrap', 'zero',
]);

/** Simple verb stemmer for regular English 3rd-person/gerund/past inflections. */
function isActionVerb(lower: string): boolean {
  if (ACTION_VERBS.has(lower)) return true;
  if (lower.length > 4 && lower.endsWith('s') && !lower.endsWith('ss')) {
    if (ACTION_VERBS.has(lower.slice(0, -1))) return true;
    if (lower.endsWith('es') && ACTION_VERBS.has(lower.slice(0, -2))) return true;
    if (lower.endsWith('ies') && ACTION_VERBS.has(lower.slice(0, -3) + 'y')) return true;
  }
  if (lower.length > 5 && lower.endsWith('ing')) {
    const stem = lower.slice(0, -3);
    if (ACTION_VERBS.has(stem) || ACTION_VERBS.has(stem + 'e')) return true;
    if (stem.length >= 2 && stem[stem.length - 1] === stem[stem.length - 2]) {
      if (ACTION_VERBS.has(stem.slice(0, -1))) return true;
    }
  }
  return false;
}

const ACTION_PARTICLES = new Set<string>([
  'on', 'off', 'down', 'up', 'out', 'in', 'away', 'back', 'shut', 'open', 'tight',
]);

const ACTOR_ROLES = new Set<string>([
  'analyst', 'assistant', 'attending', 'auditor', 'biologist', 'chemist',
  'clinician', 'coordinator', 'director', 'doctor', 'driver', 'electrician',
  'engineer', 'inspector', 'lead', 'manager', 'mechanic', 'nurse', 'operator',
  'patient', 'personnel', 'pharmacist', 'physician', 'pilot', 'practitioner',
  'proctor', 'resident', 'reviewer', 'scientist', 'specialist', 'staff', 'surgeon',
  'supervisor', 'team', 'tech', 'technician', 'therapist', 'trainee', 'user',
  'worker',
]);

const ACTOR_MODIFIERS = new Set<string>([
  'authorized', 'certified', 'chief', 'circulating', 'clinical', 'designated',
  'duty', 'field', 'lab', 'laboratory', 'lead', 'licensed', 'maintenance',
  'medical', 'on-call', 'operating', 'primary', 'qa', 'qc', 'qualified', 'quality',
  'safety', 'scrub', 'secondary', 'senior', 'service', 'shift', 'sterile',
  'surgical', 'trained', 'verifying',
]);

const OBJECT_TOOL_HEADS = new Set<string>([
  'adapter', 'alcohol', 'allen', 'ampoule', 'applicator', 'arthroscope', 'assembly',
  'autoclave', 'bag', 'bandage', 'barcode', 'basin', 'battery', 'beaker', 'blade',
  'bolt', 'bottle', 'box', 'bracket', 'brush', 'buffer', 'button', 'cabinet',
  'cable', 'caliper', 'camera', 'canister', 'cannula', 'cap', 'carton', 'cartridge',
  'case', 'catheter', 'centrifuge', 'chamber', 'chassis', 'checklist', 'clamp',
  'cleaner', 'clip', 'cloth', 'collar', 'column', 'component', 'computer',
  'connector', 'console', 'container', 'controller', 'cord', 'cover', 'cuff',
  'cuvette', 'cylinder', 'detergent', 'device', 'dial', 'disinfectant', 'dispenser',
  'display', 'door', 'drape', 'drill', 'driver', 'drum', 'electrode', 'enclosure',
  'endoscope', 'equipment', 'ethanol', 'eyewear', 'faceshield', 'fastener', 'filter',
  'fitting', 'fixture', 'flask', 'fluid', 'foil', 'forceps', 'form', 'frame',
  'funnel', 'fuse', 'gasket', 'gauge', 'gauze', 'gear', 'glass', 'glove', 'gloves',
  'goggles', 'gown', 'guard', 'guidewire', 'hammer', 'handle', 'harness', 'heater',
  'helmet', 'hex', 'holder', 'hood', 'hose', 'housing', 'implant', 'incubator',
  'indicator', 'inlet', 'instrument', 'interface', 'isopropanol', 'jacket', 'jar',
  'key', 'kit', 'knife', 'knob', 'label', 'lamp', 'latch', 'lead', 'led', 'lens',
  'lever', 'lid', 'light', 'line', 'lock', 'logbook', 'lubricant', 'machine',
  'manifold', 'manual', 'mask', 'mat', 'material', 'membrane', 'meter', 'micrometer',
  'microscope', 'module', 'monitor', 'motor', 'needle', 'nozzle', 'nut', 'o-ring',
  'outlet', 'oven', 'pack', 'package', 'pad', 'panel', 'part', 'pin', 'pipe',
  'pipette', 'plate', 'plug', 'plunger', 'port', 'pouch', 'power', 'ppe', 'printer',
  'probe', 'protector', 'pump', 'rack', 'reader', 'reagent', 'receptacle', 'regulator',
  'relay', 'reservoir', 'respirator', 'ring', 'rod', 'roller', 'ruler', 'saline',
  'sample', 'scalpel', 'scanner', 'scope', 'screen', 'screw', 'screwdriver', 'seal',
  'sensor', 'sheath', 'sheet', 'shield', 'shroud', 'sleeve', 'slide', 'socket',
  'software', 'solution', 'solvent', 'spanner', 'specimen', 'sponge', 'spool',
  'spray', 'spring', 'stand', 'station', 'sterilizer', 'stopper', 'strap', 'strip',
  'swab', 'switch', 'syringe', 'system', 'tablet', 'tag', 'tank', 'tape', 'terminal',
  'tester', 'thermometer', 'timer', 'tip', 'tissue', 'tool', 'torch', 'torque',
  'towel', 'transducer', 'tray', 'trocar', 'tube', 'tubing', 'unit', 'valve',
  'vessel', 'vial', 'washer', 'water', 'wiper', 'wire', 'workstation', 'wrench',
]);

const OBJECT_MODIFIERS = new Set<string>([
  'aluminum', 'antiseptic', 'blue', 'calibrated', 'clean', 'compressed', 'deionized',
  'digital', 'disposable', 'distilled', 'electric', 'electronic', 'emergency',
  'external', 'flexible', 'green', 'handheld', 'heavy-duty', 'hex', 'high-pressure',
  'insulated', 'internal', 'isopropyl', 'laser', 'latex', 'left', 'locking', 'low-pressure',
  'magnetic', 'main', 'manual', 'medical', 'metal', 'nitrile', 'optical', 'plastic',
  'pneumatic', 'portable', 'power', 'pressure', 'primary', 'protective', 'red',
  'reference', 'replacement', 'reusable', 'right', 'rubber', 'safety', 'secondary',
  'silicone', 'single-use', 'spare', 'stainless', 'steel', 'sterile', 'surgical',
  'temperature', 'test', 'thermal', 'titanium', 'torque', 'ultrasonic', 'upper',
  'lower', 'vacuum', 'waterproof', 'white', 'yellow',
]);

const CONDITION_TRIGGERS = new Set<string>([
  'if', 'unless', 'when', 'whenever', 'provided', 'assuming', 'until', 'before',
  'after', 'once', 'while', 'during', 'upon', 'where',
]);

const METRIC_UNITS = new Set<string>([
  '°c', '°f', 'celsius', 'fahrenheit', 'kelvin', 'ms', 's', 'sec', 'secs', 'second',
  'seconds', 'min', 'mins', 'minute', 'minutes', 'h', 'hr', 'hrs', 'hour', 'hours',
  'day', 'days', 'mm', 'cm', 'm', 'µm', 'um', 'km', 'in', 'inch', 'inches', 'ft',
  'mg', 'g', 'kg', 'µg', 'ug', 'mcg', 'lb', 'lbs', 'oz', 'ml', 'µl', 'ul', 'l',
  'cc', 'liter', 'liters', 'litre', 'litres', 'pa', 'kpa', 'mpa', 'bar', 'mbar',
  'hpa', 'psi', 'mmhg', 'torr', 'nm', 'n·m', 'n-m', 'ncm', 'mnm', 'rpm', 'rps',
  'hz', 'khz', 'mhz', 'v', 'mv', 'kv', 'a', 'ma', 'w', 'kw', 'ohm', '%', 'pct',
  'percent', 'ppm', 'ppb', 'ph', 'iu', 'mol', 'mmol', 'ft-lb', 'in-lb', 'deg',
]);

const COMPARATOR_WORDS = new Set<string>([
  '<', '<=', '≤', '>', '>=', '≥', '=', '≈', '~', '±', '+/-', 'below', 'above',
  'under', 'over', 'minimum', 'maximum', 'max', 'min', 'least', 'most', 'within',
  'between', 'approximately', 'approx', 'approx.',
]);

const HAZARD_TRIGGERS = new Set<string>([
  'never', 'prohibited', 'forbidden', 'contraindicated', 'avoid', 'refrain',
  'warning', 'caution', 'danger', 'hazard', 'hazardous', 'toxic', 'flammable',
  'corrosive', 'biohazard', 'explosive', 'radioactive', 'voltage', 'burn', 'pinch',
  'crush', 'shock', 'fatal', 'lethal', 'unsafe', 'contamination', 'don\'t',
  'mustn\'t', 'shouldn\'t', 'cannot', 'can\'t', 'forbid', 'prohibit', 'abort',
  'stop-work',
]);

const HAZARD_ACTION_NOUNS = new Set<string>([
  'reuse', 're-use', 'reprocess', 'exceed', 'submerge', 'immerse', 'touch', 'open',
  'heat', 'freeze', 'mix', 'drop', 'bend', 'kink', 'force', 'bypass', 'override',
  'modify', 'tamper', 'operate', 'inhale', 'ingest', 'expose', 'discard', 'direct',
]);

const CRITERION_HEADS = new Set<string>([
  'acceptance', 'aligned', 'alignment', 'audible', 'clear', 'click', 'complete',
  'completed', 'conforms', 'criterion', 'criteria', 'damage', 'defect', 'defects',
  'displays', 'dry', 'engaged', 'fail', 'failed', 'fails', 'flush', 'free', 'green',
  'illuminated', 'illuminates', 'intact', 'leak', 'leakage', 'leaks', 'level',
  'lit', 'locked', 'match', 'matches', 'matching', 'ok', 'pass', 'passed', 'passes',
  'passing', 'present', 'reads', 'reading', 'ready', 'sealed', 'seated', 'secure',
  'secured', 'solid', 'spec', 'specification', 'stabilizes', 'stable', 'status',
  'steady', 'tight', 'tolerance', 'turns', 'valid', 'verified', 'visible', 'zero',
]);

const VERIFICATION_VERBS = new Set<string>([
  'verify', 'confirm', 'ensure', 'check', 'validate', 'inspect', 'observe',
  'verifies', 'confirms', 'ensures', 'checks', 'validates', 'inspects',
]);

const CLAUSE_PUNCT = new Set<string>([',', ';', '.', '!', '?', ':', '(', ')', '[', ']']);
const STOP_CONNECTORS = new Set<string>([
  'and', 'or', 'then', 'the', 'a', 'an', 'of', 'in', 'on', 'at', 'to', 'for', 'with',
  'by', 'from', 'into', 'onto', 'that', 'this', 'these', 'those', 'it', 'its', 'is',
  'are', 'be', 'been', 'being', 'has', 'have', 'had', 'as', 'per', 'via', 'using',
]);
const MODAL_VERBS = new Set<string>(['must', 'shall', 'should', 'will', 'may', 'can']);

const NUMERIC_RE = /^[+-]?\d+(?:[.,]\d+)?(?:[:/-]\d+(?:[.,]\d+)?)?$/u;
const ATTACHED_METRIC_RE = /^[+-]?\d+(?:[.,]\d+)?(?:°[CF]|%|mm|cm|m|µm|um|mg|g|kg|mL|ml|µL|uL|L|ms|s|sec|min|h|hr|bar|mbar|psi|kPa|MPa|Pa|Nm|N·m|rpm|Hz|kHz|V|mV|A|mA|W|kW)$/u;
const DIMENSION_MODIFIER_RE = /^\d+(?:\.\d+)?(?:mm|cm|in|mL|ml|L|g|kg|V|W|A|gauge|ga)$/iu;
const ALPHANUM_CODE_RE = /^(?:[A-Z]{2,6}[-_/]?\d[\w.-]*|[A-Z]\d{2,}[A-Z0-9-]*)$/u;

function singularizeSimple(lower: string): string {
  if (lower.length > 3 && lower.endsWith('s') && !lower.endsWith('ss') && !lower.endsWith('us')) {
    if (lower.endsWith('ies')) return lower.slice(0, -3) + 'y';
    if (lower.endsWith('ches') || lower.endsWith('shes') || lower.endsWith('xes')) {
      return lower.slice(0, -2);
    }
    return lower.slice(0, -1);
  }
  return lower;
}

function isObjectNoun(lower: string): boolean {
  return OBJECT_TOOL_HEADS.has(lower) || OBJECT_TOOL_HEADS.has(singularizeSimple(lower));
}

function isActorRole(lower: string): boolean {
  return ACTOR_ROLES.has(lower) || ACTOR_ROLES.has(singularizeSimple(lower));
}

/**
 * Tokenize arbitrary SOP/document text into exact UTF-16 offset tokens while
 * preserving numeric values, compound units (`°C`, `N·m`, `<=`, `>=`, `±`),
 * hyphenated technical terms (`single-use`, `ISO-13485`, `10mm`), and punctuation.
 */
export function tokenizeForCrf(text: string): CrfToken[] {
  const tokens: CrfToken[] = [];
  const tokenRe =
    /<=|>=|\+\/-|[≤≥±°%]|°[CFcf]|N[·-]m|[\p{L}\p{N}]+(?:[.'’·-][\p{L}\p{N}]+)*|[^\s]/gu;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(text)) !== null) {
    const raw = match[0];
    // Split attached `°C` / `°F` / `%` if preceded directly by digits inside a single token?
    // The regex already keeps `121` separate from `°C` because `°` is non-letter/non-digit,
    // and keeps `10mm` together so dimension modifiers stay atomic.
    tokens.push({
      text: raw,
      lower: raw.toLowerCase(),
      start: match.index,
      end: match.index + raw.length,
    });
  }
  return tokens;
}

/** Pre-computed clause-level spans within a token sequence to give context-aware features. */
interface TokenClauseContext {
  inConditionClause: Uint8Array;
  inHazardClause: Uint8Array;
  inCriterionClause: Uint8Array;
}

/**
 * Scan lightweight clause-level syntactic anchors (condition prefix, prohibition prefix,
 * verification complement) so every token carries directional context without breaking
 * the strict linear-chain Markov structure of the CRF.
 */
function computeClauseContext(tokens: readonly CrfToken[]): TokenClauseContext {
  const T = tokens.length;
  const inConditionClause = new Uint8Array(T);
  const inHazardClause = new Uint8Array(T);
  const inCriterionClause = new Uint8Array(T);

  for (let i = 0; i < T; i++) {
    const w = tokens[i].lower;
    const next = tokens[i + 1]?.lower ?? '';

    // 1. Condition span: `if/when/unless/before/after/once/provided/in case ...` until `,` or `;` or `.`
    const isCondStart =
      CONDITION_TRIGGERS.has(w) ||
      (w === 'in' && next === 'case') ||
      (w === 'only' && next === 'if') ||
      (w === 'prior' && next === 'to');
    if (isCondStart) {
      let end = i;
      for (let j = i; j < Math.min(T, i + 10); j++) {
        const tj = tokens[j].lower;
        if (CLAUSE_PUNCT.has(tj)) break;
        if (j > i && (tj === 'then' || MODAL_VERBS.has(tj))) break;
        // Stop condition window before an explicit negation prohibition (`if T > 45, do not...`)
        if (j > i && (tj === 'do' || tj === 'never' || tj === 'prohibited')) break;
        end = j;
      }
      for (let j = i; j <= end; j++) inConditionClause[j] = 1;
    }

    // 2. Hazard / Prohibition span: `do not`, `must not`, `shall not`, `never`, `avoid`, `warning`, `high voltage`, ...
    const isNegPair =
      (w === 'do' || w === 'does' || w === 'must' || w === 'shall' || w === 'should' || w === 'may') &&
      next === 'not';
    const isHighRiskPair =
      (w === 'high' && (next === 'voltage' || next === 'pressure' || next === 'temperature')) ||
      (w === 'hot' && next === 'surface') ||
      (w === 'sharp' && (next === 'edge' || next === 'edges' || next === 'object' || next === 'blade')) ||
      (w === 'stop' && next === 'work');
    const isHazardStart = isNegPair || isHighRiskPair || HAZARD_TRIGGERS.has(w);

    if (isHazardStart) {
      let end = i;
      for (let j = i; j < Math.min(T, i + 9); j++) {
        const tj = tokens[j].lower;
        if (CLAUSE_PUNCT.has(tj)) break;
        // Stop before a contrasting conjunction or a new sentence clause.
        if (j > i + 1 && (tj === 'instead' || tj === 'but' || tj === 'however')) break;
        // Don't absorb standalone numeric metrics preceded by `for` / `at` / `to` after a prohibition verb.
        if (j > i + 2 && (tj === 'or' || tj === 'and') && (tokens[j + 1]?.lower === 'verify' || tokens[j + 1]?.lower === 'confirm')) {
          break;
        }
        end = j;
      }
      for (let j = i; j <= end; j++) inHazardClause[j] = 1;
    }

    // 3. Criterion complement: after `verify / confirm / ensure / check / validate` (or `acceptance criteria`)
    // Only mark criterion clause when the complement actually contains a criterion/state cue
    // (e.g., `turns`, `green`, `zero`, `leakage`, `within`, `pass`, `intact`, `is`, `are`, `that`),
    // so transitive tool inspections (`Inspect the optical probe`) keep `OBJECT_TOOL` intact!
    if (VERIFICATION_VERBS.has(w) || (w === 'acceptance' && (next === 'criteria' || next === 'criterion'))) {
      const start = VERIFICATION_VERBS.has(w) ? i + 1 : i;
      let end = start - 1;
      let hasCriterionCue = w === 'acceptance';
      for (let j = start; j < Math.min(T, start + 10); j++) {
        const tj = tokens[j].lower;
        if (CLAUSE_PUNCT.has(tj)) break;
        if (tj === 'and' && j + 1 < T && isActionVerb(tokens[j + 1].lower)) break;
        if (tj === 'before' || tj === 'after' || tj === 'if' || tj === 'unless') break;
        if (
          CRITERION_HEADS.has(tj) ||
          tj === 'that' ||
          tj === 'is' ||
          tj === 'are' ||
          tj === 'within' ||
          tj === 'no' ||
          tj === 'led'
        ) {
          hasCriterionCue = true;
        }
        end = j;
      }
      if (hasCriterionCue) {
        for (let j = start; j <= end; j++) inCriterionClause[j] = 1;
      }
    }
  }

  return { inConditionClause, inHazardClause, inCriterionClause };
}

/**
 * Extract rich lexical, orthographic, context, lexicon, and layout features
 * `phi(X, t)` for token `t` in sequence `tokens`.
 *
 * Returns a deterministic map of `featureName -> numericValue` used both by
 * inference (`computeTokenEmissions`) and exact gradient training (`trainLinearChainCrf`).
 */
export function extractTokenFeatures(
  tokens: readonly CrfToken[],
  t: number,
  options?: { layoutZone?: CrfLayoutZone; clauseContext?: TokenClauseContext },
): Map<string, number> {
  const feats = new Map<string, number>();
  const tok = tokens[t];
  const w = tok.lower;
  const raw = tok.text;
  const prev = t > 0 ? tokens[t - 1].lower : '<BOS>';
  const prev2 = t > 1 ? tokens[t - 2].lower : '<BOS>';
  const next = t + 1 < tokens.length ? tokens[t + 1].lower : '<EOS>';
  const next2 = t + 2 < tokens.length ? tokens[t + 2].lower : '<EOS>';
  const ctx = options?.clauseContext ?? computeClauseContext(tokens);

  const add = (key: string, val = 1) => {
    feats.set(key, (feats.get(key) ?? 0) + val);
  };

  // --- Punctuation & sentence-boundary features ---
  if (CLAUSE_PUNCT.has(raw)) {
    add('is_clause_punct');
    return feats;
  }
  if (t === 0 || (t > 0 && (tokens[t - 1].text === '.' || tokens[t - 1].text === ';' || tokens[t - 1].text === ':'))) {
    add('is_sent_start');
  }

  // --- Layout zone priors ---
  if (options?.layoutZone) {
    add(`zone:${options.layoutZone}`);
  }

  // --- Lexical & orthographic shape features ---
  const isNum = NUMERIC_RE.test(raw);
  const isAttachedMetric = ATTACHED_METRIC_RE.test(raw);
  const isUnit = METRIC_UNITS.has(w) || raw === '°C' || raw === '°F' || raw === '%';
  const isComp = COMPARATOR_WORDS.has(w);
  const isDimMod = DIMENSION_MODIFIER_RE.test(raw);
  const isAllCaps = raw.length >= 2 && raw === raw.toUpperCase() && raw !== raw.toLowerCase();
  const isCode = ALPHANUM_CODE_RE.test(raw);

  if (isAllCaps && (w === 'warning' || w === 'caution' || w === 'danger' || w === 'prohibited')) {
    add('allcaps_hazard_banner');
  }
  if (isCode && !isAttachedMetric && !isDimMod) {
    add('alphanum_code');
  }

  // --- METRIC_TIME features ---
  const nextIsUnit = METRIC_UNITS.has(next) || (t + 1 < tokens.length && (tokens[t + 1].text === '°C' || tokens[t + 1].text === '°F' || tokens[t + 1].text === '%'));
  const next2IsUnit = METRIC_UNITS.has(next2) || (t + 2 < tokens.length && (tokens[t + 2].text === '°C' || tokens[t + 2].text === '°F' || tokens[t + 2].text === '%'));
  const prevIsNum = t > 0 && (NUMERIC_RE.test(tokens[t - 1].text) || ATTACHED_METRIC_RE.test(tokens[t - 1].text));
  const nextIsNum = t + 1 < tokens.length && (NUMERIC_RE.test(tokens[t + 1].text) || ATTACHED_METRIC_RE.test(tokens[t + 1].text));
  const prevIsMetricPrep = prev === 'for' || prev === 'at' || prev === 'to' || prev === 'within' || prev === 'below' || prev === 'above' || prev === 'under' || prev === 'over';

  // Distinguish `10mm torque wrench` (tool dimension modifier) from `10mm` metric measurement.
  const nextIsToolish = isObjectNoun(next) || OBJECT_MODIFIERS.has(next) || isObjectNoun(next2);
  if (isDimMod && nextIsToolish && !prevIsMetricPrep) {
    add('dim_modifier_before_tool');
  } else if (isAttachedMetric) {
    add('attached_metric_token');
  }

  if (isNum) {
    if (nextIsUnit || (next === '±' || next === '+/-' || next === 'to' || next === '-' || next === '–') && next2IsUnit) {
      add('num_with_unit');
    } else if (prev === '±' || prev === '+/-' || prev === 'to' || prev === '-' || prev === '–' || COMPARATOR_WORDS.has(prev)) {
      add('num_in_metric_expr');
    } else if (prevIsMetricPrep) {
      add('num_after_metric_prep');
    }
  }
  if (isUnit && (prevIsNum || (t > 1 && NUMERIC_RE.test(tokens[t - 2].text)))) {
    add('unit_after_num');
  }
  if ((w === '±' || w === '+/-') && prevIsNum && nextIsNum) {
    add('metric_tolerance_op');
  }
  if ((w === 'to' || w === '-' || w === '–') && prevIsNum && nextIsNum && (next2IsUnit || METRIC_UNITS.has(tokens[t + 3]?.lower ?? ''))) {
    add('metric_range_connector');
  }
  if (isComp && (nextIsNum || (t + 1 < tokens.length && ATTACHED_METRIC_RE.test(tokens[t + 1].text)))) {
    add('comparator_before_num');
  }
  if ((w === 'at' && (next === 'least' || next === 'most')) || (w === 'no' && (next === 'more' || next === 'less' || next === 'later'))) {
    if (t + 2 < tokens.length && (NUMERIC_RE.test(tokens[t + 2].text) || tokens[t + 2].lower === 'than')) {
      add('bound_phrase_metric');
    }
  }

  // --- HAZARD_PROHIBITION features ---
  const isNegAuxStart =
    (w === 'do' || w === 'does' || w === 'must' || w === 'shall' || w === 'should' || w === 'may') &&
    next === 'not';
  const isNegNot =
    w === 'not' &&
    (prev === 'do' || prev === 'does' || prev === 'must' || prev === 'shall' || prev === 'should' || prev === 'may' || prev === 'is' || prev === 'are');

  if (isNegAuxStart) add('hazard_neg_aux_start');
  if (isNegNot) add('hazard_neg_not');
  if (HAZARD_TRIGGERS.has(w)) add('hazard_trigger_lex');
  if (w === 'high' && (next === 'voltage' || next === 'pressure' || next === 'temperature')) {
    add('hazard_compound_start');
  }
  if (w === 'hot' && next === 'surface') add('hazard_compound_start');
  if (w === 'stop' && next === 'work') add('hazard_compound_start');
  if (ctx.inHazardClause[t]) {
    add('in_hazard_clause');
    if (HAZARD_ACTION_NOUNS.has(w) || isActionVerb(w) || isObjectNoun(w) || OBJECT_MODIFIERS.has(w)) {
      add('hazard_content_token');
    }
  }

  // --- CONDITION features ---
  if (CONDITION_TRIGGERS.has(w)) add('condition_trigger_lex');
  if (w === 'in' && next === 'case') add('condition_trigger_lex');
  if (w === 'only' && next === 'if') add('condition_trigger_lex');
  if (w === 'prior' && next === 'to') add('condition_trigger_lex');
  if (ctx.inConditionClause[t] && !ctx.inHazardClause[t]) {
    add('in_condition_clause');
  }

  // --- ACTOR features ---
  if (isActorRole(w)) {
    add('actor_role_head');
    if (ACTOR_MODIFIERS.has(prev) || isActorRole(prev)) add('actor_after_modifier');
  }
  if (ACTOR_MODIFIERS.has(w) && (isActorRole(next) || (ACTOR_MODIFIERS.has(next) && isActorRole(next2)))) {
    add('actor_modifier_before_role');
  }

  // --- OBJECT_TOOL features ---
  if (isObjectNoun(w)) {
    add('object_tool_head');
    if (OBJECT_MODIFIERS.has(prev) || isObjectNoun(prev) || (t > 0 && DIMENSION_MODIFIER_RE.test(tokens[t - 1].text))) {
      add('object_after_modifier');
    }
  }
  if (OBJECT_MODIFIERS.has(w) && (isObjectNoun(next) || (OBJECT_MODIFIERS.has(next) && isObjectNoun(next2)))) {
    add('object_modifier_before_tool');
  }

  // --- ACTION features ---
  if (isActionVerb(w) && !ctx.inHazardClause[t]) {
    add('action_verb_lex');
    if (MODAL_VERBS.has(prev) || prev === 'to' || prev === '<BOS>' || prev === ',' || prev === 'and' || prev === 'then') {
      add('action_verb_strong_pos');
    }
    if (VERIFICATION_VERBS.has(w)) {
      add('verification_verb');
    }
  }
  if (ACTION_PARTICLES.has(w) && isActionVerb(prev)) {
    add('action_particle');
  }

  // --- CRITERION features ---
  const isCritLex = CRITERION_HEADS.has(w);
  if (isCritLex && !ctx.inHazardClause[t]) {
    add('criterion_lex');
  }
  if (w === 'zero' && (next === 'leakage' || next === 'leaks' || next === 'defects' || next === 'damage' || next === 'bubbles')) {
    add('criterion_phrase_start');
  }
  if (w === 'within' && (next === 'tolerance' || next === 'spec' || next === 'specification' || next === 'range' || next === 'limits')) {
    add('criterion_phrase_start');
  }
  if (w === 'no' && (next === 'leakage' || next === 'leaks' || next === 'leak' || next === 'cracks' || next === 'damage' || next === 'defects' || next === 'debris')) {
    add('criterion_phrase_start');
  }
  if (w === 'audible' && next === 'click') add('criterion_phrase_start');
  if (w === 'solid' && (next === 'green' || next === 'blue' || next === 'amber' || next === 'red')) {
    add('criterion_phrase_start');
  }
  if (ctx.inCriterionClause[t] && !ctx.inHazardClause[t]) {
    add('in_criterion_clause');
  }

  // --- Function / stop-word background prior ---
  if (STOP_CONNECTORS.has(w) || MODAL_VERBS.has(w)) {
    add('stop_or_modal');
  }

  // Lexical unigram & bigram keys (used both for curated overrides and supervised CRF training).
  add(`w=${w}`, 0.25);
  add(`bg=${prev}_${w}`, 0.15);

  return feats;
}

/**
 * Construct the deterministic, domain-calibrated 15-state Procedural Linear-Chain CRF model.
 * All illegal BIO transitions are mathematically masked to `-Infinity`.
 */
export function createDefaultCrfModel(): LinearChainCrfModel {
  const S = CRF_NUM_TAGS;
  const startTransitions = new Float64Array(S);
  const endTransitions = new Float64Array(S);
  const transitions = new Float64Array(S * S);
  const emissionBias = new Float64Array(S);
  const featureWeights = new Map<string, Float64Array>();

  const setWeights = (feature: string, entries: Partial<Record<CrfTag, number>>) => {
    const vec = new Float64Array(S);
    for (const [tag, val] of Object.entries(entries)) {
      const idx = CRF_TAG_INDEX[tag as CrfTag];
      if (idx !== undefined && typeof val === 'number') vec[idx] = val;
    }
    featureWeights.set(feature, vec);
  };

  // --- Base emission biases (slight preference for O unless evidence fires) ---
  emissionBias[CRF_TAG_INDEX.O] = 0.55;
  for (let s = 1; s < S; s++) {
    emissionBias[s] = isBeginTag(s) ? -0.55 : -0.75;
  }

  // --- Start & End transition priors ---
  startTransitions[CRF_TAG_INDEX.O] = 0.25;
  startTransitions[CRF_TAG_INDEX['B-ACTION']] = 0.45;
  startTransitions[CRF_TAG_INDEX['B-ACTOR']] = 0.30;
  startTransitions[CRF_TAG_INDEX['B-OBJECT_TOOL']] = 0.10;
  startTransitions[CRF_TAG_INDEX['B-CONDITION']] = 0.55;
  startTransitions[CRF_TAG_INDEX['B-METRIC_TIME']] = 0.15;
  startTransitions[CRF_TAG_INDEX['B-HAZARD_PROHIBITION']] = 0.55;
  startTransitions[CRF_TAG_INDEX['B-CRITERION']] = 0.20;

  // --- Pairwise transition matrix ---
  transitions.fill(-0.15);
  const setTrans = (from: CrfTag, to: CrfTag, score: number) => {
    transitions[CRF_TAG_INDEX[from] * S + CRF_TAG_INDEX[to]] = score;
  };

  setTrans('O', 'O', 0.55);
  // Moderate entry from O into B-* tags
  for (const label of CRF_ENTITY_LABELS) {
    setTrans('O', `B-${label}` as CrfTag, -0.05);
    setTrans(`B-${label}` as CrfTag, 'O', 0.25);
    setTrans(`I-${label}` as CrfTag, 'O', 0.25);
  }

  // Intra-entity BIO continuation affinities (B-X -> I-X and I-X -> I-X)
  setTrans('B-ACTION', 'I-ACTION', 0.25);
  setTrans('I-ACTION', 'I-ACTION', 0.20);

  setTrans('B-ACTOR', 'I-ACTOR', 1.45);
  setTrans('I-ACTOR', 'I-ACTOR', 1.25);

  setTrans('B-OBJECT_TOOL', 'I-OBJECT_TOOL', 1.55);
  setTrans('I-OBJECT_TOOL', 'I-OBJECT_TOOL', 1.35);

  setTrans('B-CONDITION', 'I-CONDITION', 1.65);
  setTrans('I-CONDITION', 'I-CONDITION', 1.55);

  setTrans('B-METRIC_TIME', 'I-METRIC_TIME', 2.05);
  setTrans('I-METRIC_TIME', 'I-METRIC_TIME', 1.95);

  setTrans('B-HAZARD_PROHIBITION', 'I-HAZARD_PROHIBITION', 1.80);
  setTrans('I-HAZARD_PROHIBITION', 'I-HAZARD_PROHIBITION', 1.70);

  setTrans('B-CRITERION', 'I-CRITERION', 1.60);
  setTrans('I-CRITERION', 'I-CRITERION', 1.50);

  // Domain-typical procedural transitions between distinct entities
  setTrans('B-ACTOR', 'B-ACTION', 0.40);
  setTrans('I-ACTOR', 'B-ACTION', 0.40);
  setTrans('B-ACTION', 'B-OBJECT_TOOL', 0.45);
  setTrans('I-ACTION', 'B-OBJECT_TOOL', 0.45);
  setTrans('B-OBJECT_TOOL', 'B-METRIC_TIME', 0.35);
  setTrans('I-OBJECT_TOOL', 'B-METRIC_TIME', 0.35);
  setTrans('B-ACTION', 'B-CRITERION', 0.35);
  setTrans('B-CONDITION', 'B-HAZARD_PROHIBITION', 0.35);
  setTrans('I-CONDITION', 'B-HAZARD_PROHIBITION', 0.35);
  setTrans('I-CONDITION', 'B-METRIC_TIME', 0.45);

  // Enforce hard -Infinity BIO structural constraints!
  applyBioTransitionMask(transitions, startTransitions);

  // --- Feature emission weights ---
  setWeights('is_clause_punct', { O: 6.0 });
  setWeights('stop_or_modal', {
    O: 1.55,
    'B-ACTION': -1.4,
    'B-ACTOR': -1.3,
    'B-OBJECT_TOOL': -1.3,
    'B-METRIC_TIME': -1.2,
    'I-ACTION': -0.8,
    'I-ACTOR': -0.9,
    'I-OBJECT_TOOL': -2.1,
  });

  // Layout zone boosts
  setWeights('zone:callout-warning', {
    'B-HAZARD_PROHIBITION': 0.9,
    'I-HAZARD_PROHIBITION': 0.7,
  });
  setWeights('zone:list', { 'B-ACTION': 0.25 });
  setWeights('zone:table', { 'B-METRIC_TIME': 0.20, 'B-OBJECT_TOOL': 0.15 });

  // ACTION features
  setWeights('action_verb_lex', { 'B-ACTION': 2.35, 'I-ACTION': 0.35, O: -0.65 });
  setWeights('action_verb_strong_pos', { 'B-ACTION': 1.25 });
  setWeights('verification_verb', { 'B-ACTION': 0.45, 'B-CRITERION': 0.25 });
  setWeights('action_particle', { 'I-ACTION': 2.15, O: -0.5 });

  // ACTOR features
  setWeights('actor_role_head', { 'B-ACTOR': 2.95, 'I-ACTOR': 2.55, O: -1.0 });
  setWeights('actor_after_modifier', { 'I-ACTOR': 2.10, 'B-ACTOR': -1.1 });
  setWeights('actor_modifier_before_role', { 'B-ACTOR': 2.75, 'I-ACTOR': 1.60, O: -0.85 });

  // OBJECT_TOOL features
  setWeights('object_tool_head', { 'B-OBJECT_TOOL': 2.75, 'I-OBJECT_TOOL': 2.35, O: -0.9 });
  setWeights('object_after_modifier', { 'I-OBJECT_TOOL': 2.10, 'B-OBJECT_TOOL': -1.1 });
  setWeights('object_modifier_before_tool', { 'B-OBJECT_TOOL': 2.65, 'I-OBJECT_TOOL': 1.75, O: -0.85 });
  setWeights('dim_modifier_before_tool', { 'B-OBJECT_TOOL': 2.85, 'B-METRIC_TIME': -1.2, O: -0.85 });
  setWeights('alphanum_code', { 'B-OBJECT_TOOL': 1.75, 'I-OBJECT_TOOL': 1.35, O: -0.4 });

  // CONDITION features
  setWeights('condition_trigger_lex', { 'B-CONDITION': 3.55, 'I-CONDITION': 0.6, O: -1.3 });
  setWeights('in_condition_clause', {
    'I-CONDITION': 1.55,
    'B-ACTION': -1.65,
    'B-OBJECT_TOOL': -1.45,
    'B-ACTOR': -0.85,
    O: -0.95,
  });

  // METRIC_TIME features
  setWeights('attached_metric_token', { 'B-METRIC_TIME': 3.55, 'I-METRIC_TIME': 2.65, O: -1.4 });
  setWeights('num_with_unit', { 'B-METRIC_TIME': 3.65, 'I-METRIC_TIME': 2.75, O: -1.5, 'I-CONDITION': -1.8, 'I-HAZARD_PROHIBITION': -1.2 });
  setWeights('num_in_metric_expr', { 'I-METRIC_TIME': 3.25, 'B-METRIC_TIME': 1.25, O: -1.2 });
  setWeights('num_after_metric_prep', { 'B-METRIC_TIME': 2.25, 'I-METRIC_TIME': 1.65, O: -0.7 });
  setWeights('unit_after_num', { 'I-METRIC_TIME': 3.65, 'B-METRIC_TIME': -1.5, O: -1.5, 'I-CONDITION': -2.0, 'I-HAZARD_PROHIBITION': -1.4 });
  setWeights('metric_tolerance_op', { 'I-METRIC_TIME': 3.65, 'B-METRIC_TIME': -1.8, O: -1.6 });
  setWeights('metric_range_connector', { 'I-METRIC_TIME': 3.10, O: -1.6 });
  setWeights('comparator_before_num', { 'B-METRIC_TIME': 3.25, 'I-METRIC_TIME': 1.55, O: -1.3, 'I-CONDITION': -1.8 });
  setWeights('bound_phrase_metric', { 'B-METRIC_TIME': 2.65, 'I-METRIC_TIME': 2.25, O: -1.0 });

  // HAZARD_PROHIBITION features
  setWeights('allcaps_hazard_banner', { 'B-HAZARD_PROHIBITION': 3.85, O: -1.6 });
  setWeights('hazard_neg_aux_start', { 'B-HAZARD_PROHIBITION': 3.95, O: -1.7 });
  setWeights('hazard_neg_not', { 'I-HAZARD_PROHIBITION': 3.85, 'B-HAZARD_PROHIBITION': 1.2, O: -1.6 });
  setWeights('hazard_trigger_lex', { 'B-HAZARD_PROHIBITION': 3.55, 'I-HAZARD_PROHIBITION': 2.85, O: -1.4 });
  setWeights('hazard_compound_start', { 'B-HAZARD_PROHIBITION': 3.35, 'I-HAZARD_PROHIBITION': 2.15, O: -1.2 });
  setWeights('in_hazard_clause', {
    'I-HAZARD_PROHIBITION': 1.95,
    'B-ACTION': -2.2,
    'B-OBJECT_TOOL': -1.9,
    'B-CRITERION': -1.6,
    O: -1.25,
  });
  setWeights('hazard_content_token', { 'I-HAZARD_PROHIBITION': 1.15, 'B-HAZARD_PROHIBITION': 0.55 });

  // CRITERION features
  setWeights('criterion_lex', { 'B-CRITERION': 2.65, 'I-CRITERION': 2.45, O: -0.95 });
  setWeights('criterion_phrase_start', { 'B-CRITERION': 3.45, 'I-CRITERION': 2.25, O: -1.35 });
  setWeights('in_criterion_clause', {
    'B-CRITERION': 1.35,
    'I-CRITERION': 2.10,
    'B-OBJECT_TOOL': -1.65,
    'I-OBJECT_TOOL': -1.55,
    O: -0.95,
  });

  return {
    tags: CRF_TAGS,
    numTags: S,
    startTransitions,
    endTransitions,
    transitions,
    emissionBias,
    featureWeights,
  };
}

/** Lazily initialized singleton default CRF model for zero-overhead reuse. */
let cachedDefaultModel: LinearChainCrfModel | undefined;

export function getDefaultCrfModel(): LinearChainCrfModel {
  if (!cachedDefaultModel) {
    cachedDefaultModel = createDefaultCrfModel();
  }
  return cachedDefaultModel;
}
