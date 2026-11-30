/**
 * Layer 1 — Spatial 2D Layout, XY-Cut++ Reading Order, Spatial k-NN Graph,
 * and General-Domain Complex Table Recovery + Arithmetic Validation.
 *
 * Clean barrel exporting all public Layer 1 functions and TypeScript interfaces.
 */

export {
  area,
  aspectRatio,
  boxMetrics,
  clamp01,
  clamp1000,
  cx,
  cy,
  extractSpatialBlockFeatures,
  fromBox1000,
  height,
  iou2D,
  iouX,
  iouY,
  isValidBox,
  median,
  medianHeight,
  medianWidth,
  overlapX,
  overlapY,
  resolveBlockId,
  toBox1000,
  unionBox,
  unionBox1000,
  width,
  type Box1000,
  type BoxMetrics,
  type BoxNormalized,
  type SpatialBlock,
  type SpatialBlockFeatures,
  type SpatialBlockLike,
  type SpatialZone,
} from './coords.ts';

export {
  detectRunningHeadersFooters,
  isNumberedHeadingBlock,
  orderBlocksXyCutPlus,
  type LayoutRegion,
  type LayoutRegionKind,
  type RunningHeaderFooterOptions,
  type RunningHeaderFooterResult,
  type XyCutOptions,
  type XyCutResult,
} from './xycut.ts';

export {
  buildSpatialGraph,
  extractSpatialKeyValueLinks,
  type EdgeFeatureVector15,
  type SpatialEdgeGeometry,
  type SpatialEdgeRelation,
  type SpatialGraph,
  type SpatialGraphEdge,
  type SpatialGraphNode,
  type SpatialGraphOptions,
  type SpatialKeyValueLink,
} from './spatial-graph.ts';

export {
  parseCellValue,
  parseLocaleNumber,
  recoverTables,
  validateTableArithmetic,
  type CellDataType,
  type ParsedCellValue,
  type RecoveredCell,
  type RecoveredTable,
  type RecoverTablesInput,
  type TableCellCitation,
  type TableColumnInterval,
  type TableRecoveryOptions,
  type TableSourceLike,
  type TableValidationCheck,
  type TableValidationIssue,
  type TableValidationKind,
} from './table-recovery.ts';
