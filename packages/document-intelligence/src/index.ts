/** Browser-first document intelligence. Source parsing and process graphs also work in Node. */
export * from './collection.ts';
export { buildProcessGraph, assessStageReadiness, retainEligibleConfirmations } from './workflow/index.js';
export type { ProcessGraph, ProcessStage, Citation, ProcessEdge } from './workflow/index.js';
export type { ExtractOptions, OcrLanguage } from './formats/types.ts';
export { matchStageText } from './matching.ts';
