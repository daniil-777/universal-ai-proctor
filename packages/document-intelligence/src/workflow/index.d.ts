export interface WorkflowBlock {
  id?: string;
  page?: number;
  text: string;
  kind?: string;
  method?: string;
  recognizer?: 'tesseract'|'pp-ocrv5'|'trocr';
  /** A newly added operator entry starts its own passage. An in-place correction retains its neighbors. */
  standalone?: boolean;
  /** Present for an explicitly typed activity in a native process notation. */
  role?: string;
  stepNumber?: number;
  /** OCR confidence is a recognizer score in [0,1], not a probability of semantic correctness. */
  confidence?: number;
  bbox?: readonly number[];
  /** Cells of one physical table row, in reading order. */
  cells?: readonly string[];
  formField?: {label:string;value:string;origin?:'pdf'|'html';name?:string;labelSource?:'caption'|'accessibility'|'machine-id'};
}
export interface WorkflowSource {
  id: string;
  name: string;
  blocks: readonly WorkflowBlock[];
}
export interface Citation {
  sourceId: string;
  sourceName: string;
  page: number;
  blockId: string;
  /** One-based line and zero-based UTF-16 character interval within the extracted block. */
  line: number;
  start: number;
  end: number;
  quote: string;
  method: string;
  confidence?: number;
  bbox?: readonly number[];
}
export interface ProcessRow {
  step: string;
  objective: string;
  instruments: string;
  actions: string;
  criteria: string;
  duration: string;
}
export interface ProcessStage {
  id: string;
  title: string;
  /** Recognition paths which contributed a witness for this stage. */
  methods?: string[];
  row: ProcessRow;
  citations: Citation[];
  /** Direct witnesses for individual fields; the keys match row, conditions and prerequisites. */
  evidence: Partial<Record<keyof ProcessRow | 'conditions' | 'prerequisites', Citation[]>>;
  conditions: string[];
  prerequisites: string[];
  review: boolean;
  /** Retained source-specific field values when distinct explicit specifications disagree. */
  alternatives: Partial<Record<keyof ProcessRow, {value: string; citations: Citation[]}[]>>;
}
export interface ProcessEdge {
  from: string;
  to: string;
  kind: 'sequence' | 'prerequisite' | 'conditional';
  condition?: string;
  /** A return path applies after entering the process. */
  repeat?: boolean;
  /** Alternative prerequisite edges in this group are combined with OR. */
  anyOf?: string;
  citations: Citation[];
  review: boolean;
}
export interface ProcessIssue {
  code: string;
  severity: 'info' | 'warning' | 'error';
  message: string;
  citations: Citation[];
  stageIds: string[];
}
export interface ProcessGraph {
  stages: ProcessStage[];
  edges: ProcessEdge[];
  issues: ProcessIssue[];
  principles: string[];
  principleEvidence: {text: string; citations: Citation[]}[];
  /** Rich rows in first-appearance order. Consult edges, conditions and issues before guidance. */
  rows: ProcessRow[];
}
/** Extract explicit activities, fields and directed relationships entirely in-process. */
export function buildProcessGraph(sources: readonly WorkflowSource[]): ProcessGraph;
export interface StageReadiness {
  stageId: string;
  status: 'complete' | 'review' | 'waiting' | 'decision' | 'ready';
  eligible: boolean;
  reasons: string[];
  waitingFor: string[];
  checks: {id: string; label: string; kind: 'condition' | 'prerequisite' | 'branch'; accepted: boolean; from?: string}[];
}
export function assessStageReadiness(graph: ProcessGraph, completedIds?: Iterable<string>, options?: {
  reviewedStageIds?: Iterable<string>;
  acceptedConditions?: Iterable<string>;
}): StageReadiness[];
/** Remove confirmations whose prerequisite, branch or review evidence was withdrawn. */
export function retainEligibleConfirmations<T extends {stageId:string; seconds:number|null}>(graph: ProcessGraph, history: readonly T[], options?: {
  reviewedStageIds?: Iterable<string>;
  acceptedConditions?: Iterable<string>;
}): T[];
