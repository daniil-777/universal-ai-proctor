import { useId, useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowDown,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Eye,
  FileDown,
  FileSearch,
  GitBranch,
  Layers,
  Package,
  ShieldAlert,
  ShieldCheck,
  Table2,
  Timer,
} from 'lucide-react';
import type { Citation } from '@cueveris/document-intelligence';
import {
  formatKeyFindingsMarkdown,
  type AssertionStatus,
  type CascadeTier,
  type CriteriaTreeNode,
  type DocumentArchetype,
  type DocumentKeyFindings,
  type ProcessTopology,
  type ProctorStrategy,
  type QualityGrade,
  type QuantitativeConstraint,
  type ReasonCode,
  type RiskTier,
  type RoutingDecision,
  type SupervisionCheckpoint,
  type VerifiedClaim,
} from '@cueveris/document-intelligence/findings';
import { Button } from '@/components/ui/button';
import type { SourceLocation } from './SourceInspector';
import { formatAssertionLabel } from './findingsBridge';
import './key-findings.css';

type SectionTab = 'all' | 'summary' | 'checkpoints' | 'hazards' | 'inventory' | 'risks';

const ARCHETYPE_LABELS: Record<DocumentArchetype, string> = {
  'structured-form': 'Structured form',
  'tabular-spec': 'Tabular spec',
  'procedural-sop': 'Procedural SOP',
  'diagram-flow': 'Diagram flow',
  'narrative-policy': 'Narrative policy',
  'scanned-handwritten': 'Scanned / handwritten',
  'mixed-bundle': 'Mixed bundle',
};

const TOPOLOGY_LABELS: Record<ProcessTopology, string> = {
  linear: 'Linear sequence',
  branching: 'Branching workflow',
  cyclical: 'Cyclical loop',
  checklist: 'Checklist',
  'non-procedural': 'Non-procedural',
};

const CASCADE_LABELS: Record<CascadeTier, string> = {
  'tier0-structured': 'Tier 0 · Structured',
  'tier1-native-spatial': 'Tier 1 · Native spatial',
  'tier2-ocr-modular': 'Tier 2 · OCR modular',
  'tier3-hard-fallback': 'Tier 3 · Fallback',
};

const QUALITY_LABELS: Record<QualityGrade, string> = {
  high: 'High quality',
  medium: 'Medium quality',
  degraded: 'Degraded scan',
  unreadable: 'Unreadable',
};

const MONITORING_LABELS: Record<ProctorStrategy['monitoringMode'], string> = {
  'strict-gated': 'Strict gated',
  'standard-sequential': 'Standard sequential',
  'compliance-checklist': 'Compliance checklist',
  'advisory-review-first': 'Advisory — review first',
};

const ROUTE_LABELS: Record<RoutingDecision, string> = {
  'auto-accept': 'Auto-accept',
  'hitl-review': 'HITL review',
  abstain: 'Abstain',
};

const PRIORITY_RANK: Record<RiskTier, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

function pct(value: number): string {
  return `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%`;
}

function qualityTone(grade: QualityGrade): 'success' | 'primary' | 'warning' | 'danger' {
  if (grade === 'high') return 'success';
  if (grade === 'medium') return 'primary';
  if (grade === 'degraded') return 'warning';
  return 'danger';
}

function confidenceTone(value: number): 'success' | 'primary' | 'warning' | 'danger' {
  if (value >= 0.8) return 'success';
  if (value >= 0.65) return 'primary';
  if (value >= 0.45) return 'warning';
  return 'danger';
}

function riskTone(tier: RiskTier): 'danger' | 'warning' | 'primary' | 'muted' {
  if (tier === 'critical') return 'danger';
  if (tier === 'high') return 'warning';
  if (tier === 'medium') return 'primary';
  return 'muted';
}

function formatCanonicalSi(constraint: QuantitativeConstraint): string {
  if (!constraint.canonicalUnit) return '—';
  if (constraint.canonicalValue !== undefined) {
    return `${Number(constraint.canonicalValue.toFixed(3))} ${constraint.canonicalUnit}`;
  }
  if (constraint.canonicalMin !== undefined && constraint.canonicalMax !== undefined) {
    return `${Number(constraint.canonicalMin.toFixed(3))}–${Number(constraint.canonicalMax.toFixed(3))} ${constraint.canonicalUnit}`;
  }
  return '—';
}

function computeEntailedRate(findings: DocumentKeyFindings): number {
  const f = findings.faithfulness;
  if (f.totalClaimsEvaluated <= 0) return f.meanEntailmentProbability;
  return (f.entailedCount + f.partialCount * 0.5) / f.totalClaimsEvaluated;
}

function dedupeVisibleCitations(citations: readonly Citation[], limit = 4): Citation[] {
  const seen = new Set<string>();
  const out: Citation[] = [];
  for (const cite of citations) {
    const lineKey = typeof cite.line === 'number' && cite.line > 0 ? String(cite.line) : '';
    const key = `${cite.sourceId}:${cite.page}:${lineKey}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cite);
    if (out.length >= limit) break;
  }
  return out;
}

function CitationChips({
  citations,
  inspect,
  limit = 4,
}: {
  citations: readonly Citation[];
  inspect: (location: SourceLocation) => void;
  limit?: number;
}) {
  const items = dedupeVisibleCitations(citations, limit);
  if (items.length === 0) return null;
  const pageCounts = new Map<string, number>();
  for (const cite of items) {
    const pageKey = `${cite.sourceId}:${cite.page}`;
    pageCounts.set(pageKey, (pageCounts.get(pageKey) ?? 0) + 1);
  }
  return (
    <div className="kf-cite-list" aria-label="Source citations">
      {items.map((cite, idx) => {
        const pageKey = `${cite.sourceId}:${cite.page}`;
        const showLine =
          (pageCounts.get(pageKey) ?? 0) > 1 && typeof cite.line === 'number' && cite.line > 0;
        return (
          <button
            key={`${cite.sourceId}-${cite.page}-${cite.line ?? ''}-${cite.blockId ?? idx}`}
            type="button"
            className="kf-cite-chip"
            title={cite.quote}
            onClick={() =>
              inspect({
                sourceId: cite.sourceId,
                page: cite.page,
                blockId: cite.blockId,
              })
            }
          >
            <FileSearch aria-hidden="true" />
            <span>
              {cite.sourceName} · p.{cite.page}
              {showLine ? `, l.${cite.line}` : ''}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function AssertionPill({ status }: { status: AssertionStatus }) {
  const label = formatAssertionLabel(status);
  if (!label) return null;
  const tone =
    status === 'NEGATED_PROHIBITED'
      ? 'danger'
      : status === 'CONDITIONAL_POSSIBLE'
        ? 'warning'
        : status === 'PRESENT_MANDATORY'
          ? 'primary'
          : 'muted';
  return <span className={`kf-pill kf-pill--${tone}`}>{label}</span>;
}

function ReasonCodeChips({ codes }: { codes: readonly ReasonCode[] }) {
  if (!codes.length) return null;
  return (
    <div className="kf-reason-list" aria-label="Feature attribution reason codes">
      {codes.map((reason) => {
        const sign = reason.contribution >= 0 ? '+' : '';
        const tone =
          reason.direction === 'negative'
            ? 'negative'
            : reason.direction === 'positive'
              ? 'positive'
              : 'neutral';
        return (
          <span key={reason.code} className="kf-reason-chip" title={`${reason.code}: ${reason.label}`}>
            <span>{reason.label}</span>
            <span className={`kf-reason-delta kf-reason-delta--${tone}`}>
              {sign}
              {reason.contribution.toFixed(2)}
            </span>
          </span>
        );
      })}
    </div>
  );
}

function CriteriaTreeBranch({
  node,
  inspect,
}: {
  node: CriteriaTreeNode;
  inspect: (location: SourceLocation) => void;
}) {
  if (node.kind === 'gate') {
    const opLabel = node.operator === 'SEQUENCE_BEFORE' ? 'SEQ' : node.operator;
    return (
      <li>
        <div className="kf-tree-gate-row">
          <span className={`kf-op-badge kf-op-badge--${node.operator}`}>{opLabel}</span>
          <span className="kf-tree-gate-label">{node.label}</span>
        </div>
        {node.children.length > 0 && (
          <ul className="kf-tree">
            {node.children.map((child) => (
              <CriteriaTreeBranch key={child.id} node={child} inspect={inspect} />
            ))}
          </ul>
        )}
      </li>
    );
  }

  return (
    <li>
      <div className="kf-tree-leaf" data-status={node.assertionStatus}>
        <div className="kf-tree-leaf-top">
          <span className="kf-pill kf-pill--muted">
            {node.nodeType === 'THRESHOLD' ? 'Threshold' : 'Check'}
          </span>
          <AssertionPill status={node.assertionStatus} />
          <span>{node.label}</span>
          {node.quantitative && (
            <code
              className="kf-quant-code"
              title={
                node.quantitative.canonicalUnit
                  ? `Canonical SI: ${formatCanonicalSi(node.quantitative)}`
                  : undefined
              }
            >
              {node.quantitative.raw}
            </code>
          )}
          <span className="kf-pill kf-pill--muted">{pct(node.calibratedConfidence)}</span>
        </div>
        <CitationChips citations={node.citations} inspect={inspect} limit={2} />
      </div>
    </li>
  );
}

function ClaimList({
  claims,
  inspect,
}: {
  claims: readonly VerifiedClaim[];
  inspect: (location: SourceLocation) => void;
}) {
  if (claims.length === 0) return null;
  return (
    <ul className="kf-claim-list">
      {claims.map((claim) => (
        <li key={claim.id} className="kf-claim-item">
          <p className="kf-claim-text">{claim.text}</p>
          <div className="kf-claim-meta">
            <AssertionPill status={claim.assertionStatus} />
            <span className={`kf-pill kf-pill--${confidenceTone(claim.calibratedConfidence)}`}>
              {pct(claim.calibratedConfidence)} conf.
            </span>
            {claim.verification.guardrailAction === 'downgraded-to-verbatim' && (
              <span className="kf-pill kf-pill--muted">Verbatim quote</span>
            )}
          </div>
          <CitationChips citations={claim.citations} inspect={inspect} limit={3} />
        </li>
      ))}
    </ul>
  );
}

function CheckpointCard({
  checkpoint,
  inspect,
  onSelectStage,
  availableStageIds,
  defaultOpenTree,
}: {
  checkpoint: SupervisionCheckpoint;
  inspect: (location: SourceLocation) => void;
  onSelectStage?: (stageId: string) => void;
  availableStageIds?: ReadonlySet<string>;
  defaultOpenTree: boolean;
}) {
  const canJumpStage =
    Boolean(onSelectStage) &&
    Boolean(checkpoint.stageId) &&
    (availableStageIds
      ? availableStageIds.has(checkpoint.stageId)
      : !checkpoint.stageId.startsWith('policy-') && !checkpoint.stageId.startsWith('doc-'));
  return (
    <article className="kf-checkpoint-card" aria-label={`Checkpoint ${checkpoint.orderIndex + 1}: ${checkpoint.title}`}>
      <div className="kf-checkpoint-head">
        <div className="kf-checkpoint-title-group">
          <span className="kf-checkpoint-index" aria-hidden="true">
            {checkpoint.orderIndex + 1}
          </span>
          <h4 className="kf-checkpoint-title">{checkpoint.title}</h4>
        </div>
        <div className="kf-checkpoint-badges">
          <span className={`kf-pill kf-pill--${riskTone(checkpoint.riskTier)}`}>
            {checkpoint.riskTier} risk
          </span>
          <span className={`kf-pill kf-pill--${confidenceTone(checkpoint.calibratedConfidence)}`}>
            {pct(checkpoint.calibratedConfidence)} conf.
          </span>
          {checkpoint.hitlRequired && (
            <span className="kf-pill kf-pill--warning">HITL review</span>
          )}
          {canJumpStage && onSelectStage && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onSelectStage(checkpoint.stageId)}
            >
              View stage
              <ArrowUpRight aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>

      <p className="kf-claim-text">{checkpoint.summary.text}</p>

      {(checkpoint.timingWindow ||
        checkpoint.observableVisualCues.length > 0 ||
        checkpoint.requiredTools.length > 0 ||
        checkpoint.requiredActors.length > 0) && (
        <div className="kf-checkpoint-cues">
          {checkpoint.timingWindow && (
            <span className="kf-pill kf-pill--primary">
              <Timer aria-hidden="true" />
              {checkpoint.timingWindow.raw}
            </span>
          )}
          {checkpoint.observableVisualCues.slice(0, 4).map((cue, idx) => (
            <span key={idx} className="kf-pill kf-pill--muted">
              <Eye aria-hidden="true" />
              {cue}
            </span>
          ))}
          {checkpoint.requiredTools.slice(0, 4).map((tool) => (
            <span key={tool} className="kf-pill kf-pill--muted">
              Tool: {tool}
            </span>
          ))}
          {checkpoint.requiredActors.slice(0, 3).map((actor) => (
            <span key={actor} className="kf-pill kf-pill--muted">
              Role: {actor}
            </span>
          ))}
        </div>
      )}

      <details className="kf-tree-details" open={defaultOpenTree || undefined}>
        <summary>
          Boolean pass/fail criteria tree ({checkpoint.criteriaTree.leafCount}{' '}
          {checkpoint.criteriaTree.leafCount === 1 ? 'check' : 'checks'}
          {checkpoint.criteriaTree.hasQuantitativeThresholds ? ' · thresholds' : ''}
          {checkpoint.criteriaTree.hasProhibitionGuards ? ' · prohibition guard' : ''})
        </summary>
        <ul className="kf-tree" aria-label={`Criteria tree for ${checkpoint.title}`}>
          <CriteriaTreeBranch node={checkpoint.criteriaTree.root} inspect={inspect} />
        </ul>
      </details>

      <CitationChips citations={checkpoint.citations} inspect={inspect} limit={4} />
    </article>
  );
}

/**
 * Compact above-the-fold executive strip placed in `DocumentWorkspace` so
 * supervisors immediately see confidence, faithfulness, hazards, and HITL counts
 * while keeping the stage guide immediately accessible.
 */
export function KeyFindingsBanner({
  findings,
  targetId,
}: {
  findings: DocumentKeyFindings;
  targetId: string;
}) {
  const entailedRate = computeEntailedRate(findings);
  const hazardCount = findings.hazardsAndProhibitions.length;
  const hitlCount = findings.hitlChecklist.length;
  const conflictCount =
    findings.anomaliesAndConflicts.crossDocConflicts.length +
    findings.anomaliesAndConflicts.arithmeticFailures.length +
    findings.anomaliesAndConflicts.structuralAnomalies.length;

  const jumpToBrief = () => {
    document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <section className="kf-banner" aria-label="Proctor supervision brief overview">
      <div className="kf-banner-copy">
        <span className="kf-banner-kicker">
          <ShieldCheck aria-hidden="true" />
          Key findings &amp; proctor brief · {MONITORING_LABELS[findings.proctorStrategy.monitoringMode]}
        </span>
        <p className="kf-banner-headline">{findings.executiveSummary.headline}</p>
      </div>
      <div className="kf-banner-meta">
        <span className={`kf-pill kf-pill--${confidenceTone(findings.pipelineTelemetry.overallCalibratedConfidence)}`}>
          {pct(findings.pipelineTelemetry.overallCalibratedConfidence)} confidence
        </span>
        <span className="kf-pill kf-pill--success">{pct(entailedRate)} entailed</span>
        {hazardCount > 0 && (
          <span className="kf-pill kf-pill--danger">
            <AlertOctagon aria-hidden="true" />
            {hazardCount} {hazardCount === 1 ? 'hazard / Do NOT' : 'hazards / Do NOT'}
          </span>
        )}
        {(hitlCount > 0 || conflictCount > 0) && (
          <span className="kf-pill kf-pill--warning">
            <AlertTriangle aria-hidden="true" />
            {hitlCount > 0 ? `${hitlCount} HITL` : `${conflictCount} alert${conflictCount === 1 ? '' : 's'}`}
          </span>
        )}
        <Button type="button" variant="outline" size="sm" onClick={jumpToBrief}>
          Open brief
          <ArrowDown aria-hidden="true" />
        </Button>
      </div>
    </section>
  );
}

export interface KeyFindingsPanelProps {
  findings: DocumentKeyFindings;
  inspect: (location: SourceLocation) => void;
  onSelectStage?: (stageId: string) => void;
  availableStageIds?: ReadonlySet<string>;
  id?: string;
  prominent?: boolean;
}

/**
 * Grounded **Key Findings & Proctor Supervision Brief** panel rendering all 8
 * Layer 5 sections with interactive source provenance, Boolean Criteria Decision
 * Trees, negated prohibition callouts, Local-DIFFI anomaly attributions, HITL
 * verification queue, and Markdown export.
 */
export function KeyFindingsPanel({
  findings,
  inspect,
  onSelectStage,
  availableStageIds,
  id,
  prominent = false,
}: KeyFindingsPanelProps) {
  const [activeTab, setActiveTab] = useState<SectionTab>('all');
  const [copied, setCopied] = useState(false);
  const [showAllParams, setShowAllParams] = useState(false);
  const tabPrefix = useId();

  const entailedRate = useMemo(() => computeEntailedRate(findings), [findings]);
  const sortedHitl = useMemo(
    () =>
      [...findings.hitlChecklist].sort(
        (a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || b.expectedRisk - a.expectedRisk,
      ),
    [findings.hitlChecklist],
  );

  const anomalyCount =
    findings.anomaliesAndConflicts.crossDocConflicts.length +
    findings.anomaliesAndConflicts.arithmeticFailures.length +
    findings.anomaliesAndConflicts.structuralAnomalies.length;
  const risksTotal = anomalyCount + sortedHitl.length;
  const inventoryTotal =
    findings.requirementsInventory.actorsAndRoles.length +
    findings.requirementsInventory.equipmentAndMaterials.length +
    findings.requirementsInventory.quantitativeLimits.length +
    findings.requirementsInventory.extractedParameters.length +
    findings.requirementsInventory.extractedTables.length;

  const handleCopyBrief = async () => {
    const markdown = formatKeyFindingsMarkdown(findings);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(markdown);
      } else {
        const helper = document.createElement('textarea');
        helper.value = markdown;
        helper.setAttribute('readonly', '');
        helper.style.position = 'fixed';
        helper.style.opacity = '0';
        document.body.appendChild(helper);
        helper.select();
        document.execCommand('copy');
        document.body.removeChild(helper);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2400);
    } catch {
      setCopied(false);
    }
  };

  const handleExportMarkdown = () => {
    const markdown = formatKeyFindingsMarkdown(findings);
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'cueveris-proctor-brief.md';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const show = (tab: SectionTab) => activeTab === 'all' || activeTab === tab;
  const cov = findings.processOverview.coverage;
  const comp = findings.processOverview.estimatedComplexity;
  const tele = findings.pipelineTelemetry;
  const faith = findings.faithfulness;
  const inv = findings.requirementsInventory;
  const ac = findings.anomaliesAndConflicts;
  const strat = findings.proctorStrategy;
  const visibleParams = showAllParams ? inv.extractedParameters : inv.extractedParameters.slice(0, 12);

  const tabs: { id: SectionTab; label: string; count?: number; tone?: 'danger' | 'warn' }[] = [
    { id: 'all', label: 'All sections' },
    { id: 'summary', label: 'Summary & strategy' },
    { id: 'checkpoints', label: 'Checkpoints', count: findings.supervisionCheckpoints.length },
    {
      id: 'hazards',
      label: 'Hazards & Do NOT',
      count: findings.hazardsAndProhibitions.length,
      tone: findings.hazardsAndProhibitions.length > 0 ? 'danger' : undefined,
    },
    { id: 'inventory', label: 'Requirements', count: inventoryTotal },
    {
      id: 'risks',
      label: 'Anomalies & HITL',
      count: risksTotal,
      tone: risksTotal > 0 ? 'warn' : undefined,
    },
  ];

  return (
    <section
      id={id}
      className={`doc-card kf-panel${prominent ? ' kf-panel--prominent' : ''}`}
      aria-label="Key findings and proctor supervision brief"
    >
      <header className="kf-header">
        <div className="kf-header-title">
          <h2>
            <ClipboardCheck aria-hidden="true" />
            Key findings &amp; proctor supervision brief
          </h2>
          <p className="kf-headline">{findings.executiveSummary.headline}</p>
        </div>
        <div className="kf-header-actions">
          <Button type="button" variant="outline" size="sm" onClick={() => void handleCopyBrief()}>
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            {copied ? 'Copied brief' : 'Copy brief'}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={handleExportMarkdown}>
            <FileDown aria-hidden="true" />
            Export brief (.md)
          </Button>
        </div>
      </header>

      {/* Telemetry & Faithfulness Ribbon */}
      <div className="kf-metrics" aria-label="Brief quality and verification metrics">
        <div className="kf-metric-card">
          <span className="kf-metric-label">Document coverage</span>
          <div className="kf-metric-value">
            <span>
              {cov.documentCount} {cov.documentCount === 1 ? 'doc' : 'docs'} · {cov.totalPages}{' '}
              {cov.totalPages === 1 ? 'pg' : 'pgs'}
            </span>
          </div>
          <span className="kf-metric-sub">
            {TOPOLOGY_LABELS[findings.processOverview.topology]} ·{' '}
            {findings.documentArchetypes.map((a) => ARCHETYPE_LABELS[a]).join(', ')}
          </span>
        </div>

        <div className="kf-metric-card">
          <span className="kf-metric-label">Calibrated confidence</span>
          <div className="kf-metric-value">
            <span>{pct(tele.overallCalibratedConfidence)}</span>
            <span className={`kf-pill kf-pill--${confidenceTone(tele.overallCalibratedConfidence)}`}>
              {comp.score} complexity
            </span>
          </div>
          <span className="kf-metric-sub">
            {tele.routingBreakdown.autoAccept} auto-accept · {tele.routingBreakdown.hitlReview} HITL ·{' '}
            {tele.routingBreakdown.abstain} abstain
          </span>
        </div>

        <div className="kf-metric-card">
          <span className="kf-metric-label">Faithfulness verified</span>
          <div className="kf-metric-value">
            <span>{pct(entailedRate)} entailed</span>
            {faith.zeroUngroundedClaims && (
              <span className="kf-pill kf-pill--success">0 ungrounded</span>
            )}
          </div>
          <span className="kf-metric-sub">
            {pct(faith.exactCitationRate)} exact citations · {faith.entailedCount}/{faith.totalClaimsEvaluated} entailed
          </span>
        </div>

        <div className="kf-metric-card">
          <span className="kf-metric-label">Quality &amp; cascade tier</span>
          <div className="kf-metric-value">
            <span className={`kf-pill kf-pill--${qualityTone(tele.overallQualityGrade)}`}>
              {QUALITY_LABELS[tele.overallQualityGrade]}
            </span>
          </div>
          <span className="kf-metric-sub">
            {tele.cascadeTiersUsed.map((tier) => CASCADE_LABELS[tier]).join(' · ') || 'Native extraction'}
          </span>
        </div>
      </div>

      {/* Section Filter Bar */}
      <div className="kf-tabs" role="tablist" aria-label="Key findings sections">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            id={`${tabPrefix}-tab-${tab.id}`}
            type="button"
            role="tab"
            className="kf-tab"
            aria-selected={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
          >
            <span>{tab.label}</span>
            {tab.count !== undefined && (
              <span
                className={`kf-tab-count${tab.tone ? ` kf-tab-count--${tab.tone}` : ''}`}
              >
                {tab.count}
              </span>
            )}
          </button>
        ))}
      </div>

      <div className="kf-body">
        {/* a) Executive Summary & Process Objective / Scope */}
        {show('summary') && (
          <section className="kf-section" aria-labelledby={`${tabPrefix}-exec`}>
            <div className="kf-section-head">
              <h3 id={`${tabPrefix}-exec`}>
                <Layers aria-hidden="true" />
                Executive summary &amp; process objective
              </h3>
              <span className="kf-pill kf-pill--primary">
                {comp.stageCount} {comp.stageCount === 1 ? 'stage' : 'stages'} · {comp.gateCount} gates ·{' '}
                {comp.thresholdCount} thresholds
              </span>
            </div>

            <p className="kf-overview-text">{findings.executiveSummary.overview}</p>

            {findings.executiveSummary.synthesisBullets.length > 0 && (
              <ClaimList claims={findings.executiveSummary.synthesisBullets} inspect={inspect} />
            )}

            {(findings.objectiveAndScope.objectives.length > 0 ||
              findings.objectiveAndScope.applicability.length > 0 ||
              findings.objectiveAndScope.preconditions.length > 0 ||
              findings.objectiveAndScope.exclusionsAndContext.length > 0 ||
              findings.objectiveAndScope.targetArtifacts.length > 0) && (
              <div className="kf-scope-grid">
                {findings.objectiveAndScope.objectives.length > 0 && (
                  <div className="kf-subcard">
                    <h4>Process objective</h4>
                    <ClaimList claims={findings.objectiveAndScope.objectives} inspect={inspect} />
                  </div>
                )}
                {findings.objectiveAndScope.applicability.length > 0 && (
                  <div className="kf-subcard">
                    <h4>Scope &amp; applicability</h4>
                    <ClaimList claims={findings.objectiveAndScope.applicability} inspect={inspect} />
                  </div>
                )}
                {findings.objectiveAndScope.preconditions.length > 0 && (
                  <div className="kf-subcard">
                    <h4>Preconditions</h4>
                    <ClaimList claims={findings.objectiveAndScope.preconditions} inspect={inspect} />
                  </div>
                )}
                {(findings.objectiveAndScope.exclusionsAndContext.length > 0 ||
                  findings.objectiveAndScope.targetArtifacts.length > 0) && (
                  <div className="kf-subcard">
                    <h4>Target artifacts &amp; exclusions</h4>
                    {findings.objectiveAndScope.targetArtifacts.length > 0 && (
                      <div className="kf-inventory-pills">
                        {findings.objectiveAndScope.targetArtifacts.map((artifact) => (
                          <span key={artifact} className="kf-pill kf-pill--primary">
                            {artifact}
                          </span>
                        ))}
                      </div>
                    )}
                    <ClaimList
                      claims={findings.objectiveAndScope.exclusionsAndContext}
                      inspect={inspect}
                    />
                  </div>
                )}
              </div>
            )}

            {findings.executiveSummary.documents.length > 0 && (
              <details open={findings.executiveSummary.documents.length <= 4 || undefined}>
                <summary>
                  Source document coverage ({findings.executiveSummary.documents.length})
                </summary>
                <div className="kf-table-wrap">
                  <table className="kf-table">
                    <thead>
                      <tr>
                        <th>Document</th>
                        <th>Archetype</th>
                        <th>Pages</th>
                        <th>Quality</th>
                        <th>Est. CER</th>
                        <th>Extracted</th>
                        <th>Inspect</th>
                      </tr>
                    </thead>
                    <tbody>
                      {findings.executiveSummary.documents.map((doc) => (
                        <tr key={doc.sourceId}>
                          <td>
                            <strong>{doc.sourceName}</strong>
                          </td>
                          <td>
                            <span className="kf-pill kf-pill--muted">
                              {ARCHETYPE_LABELS[doc.detectedArchetype]}
                            </span>
                          </td>
                          <td className="kf-num">{doc.pages}</td>
                          <td>
                            <span className={`kf-pill kf-pill--${qualityTone(doc.qualityGrade)}`}>
                              {doc.qualityGrade}
                            </span>
                          </td>
                          <td className="kf-num">{pct(doc.estimatedCer)}</td>
                          <td className="kf-num">
                            {doc.stagesContributed} stages · {doc.tablesRecovered} tables ·{' '}
                            {doc.fieldsExtracted} fields
                            {doc.prohibitionsFound > 0 ? ` · ${doc.prohibitionsFound} Do NOT` : ''}
                          </td>
                          <td>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              aria-label={`Inspect ${doc.sourceName}`}
                              onClick={() => inspect({ sourceId: doc.sourceId, page: 1 })}
                            >
                              Inspect
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            )}
          </section>
        )}

        {/* d) High-Risk Hazards & Negated Prohibitions ("Do NOT") — surfaced early so safety directives are never buried */}
        {show('hazards') && (findings.hazardsAndProhibitions.length > 0 || activeTab === 'hazards') && (
          <section className="kf-section" aria-labelledby={`${tabPrefix}-hazards`}>
            <div className="kf-section-head kf-section-head--danger">
              <h3 id={`${tabPrefix}-hazards`}>
                <ShieldAlert aria-hidden="true" />
                High-risk hazards &amp; negated prohibitions (&ldquo;Do NOT&rdquo;)
              </h3>
              <span
                className={`kf-pill kf-pill--${findings.hazardsAndProhibitions.length > 0 ? 'danger' : 'success'}`}
              >
                {findings.hazardsAndProhibitions.length}{' '}
                {findings.hazardsAndProhibitions.length === 1 ? 'directive' : 'directives'}
              </span>
            </div>

            {findings.hazardsAndProhibitions.length === 0 ? (
              <p className="kf-empty-note">
                No explicit negated prohibitions or stop-work safety hazards were detected in the uploaded documents.
              </p>
            ) : (
              <div className="kf-hazard-list">
                {findings.hazardsAndProhibitions.map((hazard) => (
                  <article
                    key={hazard.id}
                    className="kf-hazard-card"
                    data-severity={hazard.severity}
                    data-status={hazard.assertionStatus}
                  >
                    <div className="kf-hazard-head">
                      <span className="kf-pill kf-pill--danger">
                        <AlertOctagon aria-hidden="true" />
                        {hazard.assertionStatus === 'NEGATED_PROHIBITED' ? 'DO NOT · PROHIBITED' : hazard.category.toUpperCase()}
                      </span>
                      <span className={`kf-pill kf-pill--${hazard.severity === 'medium' ? 'warning' : 'danger'}`}>
                        {hazard.severity} severity
                      </span>
                      <span className="kf-pill kf-pill--muted">
                        {pct(hazard.calibratedConfidence)} conf.
                      </span>
                      {hazard.collidesWithActiveStageIds.length > 0 && (
                        <span className="kf-pill kf-pill--danger">
                          Collides with {hazard.collidesWithActiveStageIds.join(', ')}
                        </span>
                      )}
                    </div>
                    <p className="kf-hazard-action">{hazard.prohibitedActionOrItem}</p>
                    {hazard.text !== hazard.prohibitedActionOrItem && (
                      <p className="kf-hazard-body">{hazard.text}</p>
                    )}
                    {hazard.conditionGuard && (
                      <p className="kf-hazard-guard">Condition guard: {hazard.conditionGuard}</p>
                    )}
                    {hazard.reasonCodes && <ReasonCodeChips codes={hazard.reasonCodes} />}
                    <CitationChips citations={hazard.citations} inspect={inspect} limit={3} />
                  </article>
                ))}
              </div>
            )}
          </section>
        )}

        {/* b) Proctor Supervision Strategy */}
        {show('summary') && (
          <section className="kf-section" aria-labelledby={`${tabPrefix}-strategy`}>
            <div className="kf-section-head">
              <h3 id={`${tabPrefix}-strategy`}>
                <ShieldCheck aria-hidden="true" />
                Proctor supervision strategy
              </h3>
              <span className="kf-pill kf-pill--primary">
                Mode: {MONITORING_LABELS[strat.monitoringMode]}
              </span>
            </div>

            <div className="kf-strategy-narrative">{strat.supervisionPlanNarrative}</div>

            <div className="kf-strategy-grid">
              <div className="kf-subcard">
                <h4>Visual cues to observe ({strat.criticalWatchpoints.length})</h4>
                {strat.criticalWatchpoints.length === 0 ? (
                  <p className="kf-empty-note">No specific visual watchpoints extracted.</p>
                ) : (
                  <ul className="kf-watchpoint-list">
                    {strat.criticalWatchpoints.slice(0, 8).map((wp, idx) => (
                      <li key={idx} className="kf-watchpoint-item">
                        <div>
                          <span className="kf-pill kf-pill--primary">{wp.category}</span>{' '}
                          <span>{wp.cue}</span>
                        </div>
                        <CitationChips citations={wp.citations} inspect={inspect} limit={2} />
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="kf-subcard">
                <h4>Escalation &amp; stop-work triggers ({strat.escalationAndStopConditions.length})</h4>
                {strat.escalationAndStopConditions.length === 0 ? (
                  <p className="kf-empty-note">No escalation rules triggered.</p>
                ) : (
                  <ul className="kf-escalation-list">
                    {strat.escalationAndStopConditions.map((rule) => (
                      <li
                        key={rule.id}
                        className="kf-escalation-item"
                        data-severity={rule.severity}
                      >
                        <div className="kf-alert-head">
                          <span
                            className={`kf-pill kf-pill--${rule.severity === 'stop-work' ? 'danger' : rule.severity === 'supervisor-confirm' ? 'warning' : 'primary'}`}
                          >
                            {rule.severity.replace('-', ' ')}
                          </span>
                          <span className="kf-escalation-trigger">{rule.trigger}</span>
                        </div>
                        <p className="kf-escalation-action">{rule.recommendedAction}</p>
                        <CitationChips citations={rule.citations} inspect={inspect} limit={2} />
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {(strat.timingWindows.length > 0 || strat.mandatorySequenceInvariants.length > 0) && (
                <div className="kf-subcard">
                  <h4>Timing &amp; sequence checkpoints</h4>
                  {strat.timingWindows.length > 0 && (
                    <ul className="kf-watchpoint-list">
                      {strat.timingWindows.map((tw, idx) => (
                        <li key={`${tw.stageId}-${idx}`} className="kf-watchpoint-item">
                          <div>
                            <strong>{tw.stageTitle}:</strong>{' '}
                            <code className="kf-quant-code">{tw.raw}</code>
                          </div>
                          <CitationChips citations={tw.citations} inspect={inspect} limit={2} />
                        </li>
                      ))}
                    </ul>
                  )}
                  <ClaimList claims={strat.mandatorySequenceInvariants} inspect={inspect} />
                </div>
              )}

              {strat.preSessionReadinessGates.length > 0 && (
                <div className="kf-subcard">
                  <h4>Pre-session readiness gates ({strat.preSessionReadinessGates.length})</h4>
                  <ClaimList claims={strat.preSessionReadinessGates} inspect={inspect} />
                </div>
              )}
            </div>
          </section>
        )}

        {/* c) Critical Checkpoints & Boolean Criteria Decision Tree */}
        {show('checkpoints') && (
          <section className="kf-section" aria-labelledby={`${tabPrefix}-checkpoints`}>
            <div className="kf-section-head">
              <h3 id={`${tabPrefix}-checkpoints`}>
                <GitBranch aria-hidden="true" />
                Critical checkpoints &amp; Boolean criteria decision trees
              </h3>
              <span className="kf-pill kf-pill--primary">
                {findings.supervisionCheckpoints.length}{' '}
                {findings.supervisionCheckpoints.length === 1 ? 'checkpoint' : 'checkpoints'}
              </span>
            </div>

            {findings.supervisionCheckpoints.length === 0 ? (
              <p className="kf-empty-note">
                No supervision checkpoints were synthesized for this document bundle.
              </p>
            ) : (
              <div className="kf-checkpoints">
                {findings.supervisionCheckpoints.map((cp, index) => (
                  <CheckpointCard
                    key={cp.id}
                    checkpoint={cp}
                    inspect={inspect}
                    onSelectStage={onSelectStage}
                    availableStageIds={availableStageIds}
                    defaultOpenTree={index < 2 || findings.supervisionCheckpoints.length <= 3}
                  />
                ))}
              </div>
            )}
          </section>
        )}

        {/* e) Requirements Inventory */}
        {show('inventory') && (
          <section className="kf-section" aria-labelledby={`${tabPrefix}-inventory`}>
            <div className="kf-section-head">
              <h3 id={`${tabPrefix}-inventory`}>
                <Package aria-hidden="true" />
                Requirements inventory
              </h3>
              <span className="kf-pill kf-pill--muted">{inventoryTotal} items</span>
            </div>

            <div className="kf-scope-grid">
              <div className="kf-subcard">
                <h4>Equipment &amp; materials ({inv.equipmentAndMaterials.length})</h4>
                {inv.equipmentAndMaterials.length === 0 ? (
                  <p className="kf-empty-note">No specific equipment or materials listed.</p>
                ) : (
                  <div className="kf-inventory-pills">
                    {inv.equipmentAndMaterials.map((item) => (
                      <span
                        key={item.id}
                        className="kf-entity-chip"
                        title={item.aliases.length > 0 ? `Aliases: ${item.aliases.join(', ')}` : undefined}
                      >
                        <span>{item.canonicalName}</span>
                        {item.citations[0] && (
                          <button
                            type="button"
                            onClick={() =>
                              inspect({
                                sourceId: item.citations[0].sourceId,
                                page: item.citations[0].page,
                                blockId: item.citations[0].blockId,
                              })
                            }
                          >
                            p.{item.citations[0].page}
                          </button>
                        )}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="kf-subcard">
                <h4>Actors &amp; roles ({inv.actorsAndRoles.length})</h4>
                {inv.actorsAndRoles.length === 0 ? (
                  <p className="kf-empty-note">No specific actors or roles identified.</p>
                ) : (
                  <div className="kf-inventory-pills">
                    {inv.actorsAndRoles.map((actor) => (
                      <span
                        key={actor.id}
                        className="kf-entity-chip"
                        title={actor.aliases.length > 0 ? `Aliases: ${actor.aliases.join(', ')}` : undefined}
                      >
                        <span>{actor.canonicalName}</span>
                        {actor.citations[0] && (
                          <button
                            type="button"
                            onClick={() =>
                              inspect({
                                sourceId: actor.citations[0].sourceId,
                                page: actor.citations[0].page,
                                blockId: actor.citations[0].blockId,
                              })
                            }
                          >
                            p.{actor.citations[0].page}
                          </button>
                        )}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {inv.preconditions.length > 0 && (
              <div className="kf-subcard">
                <h4>Documented preconditions ({inv.preconditions.length})</h4>
                <ClaimList claims={inv.preconditions} inspect={inspect} />
              </div>
            )}

            {inv.quantitativeLimits.length > 0 && (
              <div className="kf-subcard">
                <h4>Quantitative thresholds &amp; tolerances ({inv.quantitativeLimits.length})</h4>
                <div className="kf-table-wrap">
                  <table className="kf-table">
                    <thead>
                      <tr>
                        <th>Parameter</th>
                        <th>Specification</th>
                        <th>Canonical SI</th>
                        <th>Status</th>
                        <th>Source</th>
                      </tr>
                    </thead>
                    <tbody>
                      {inv.quantitativeLimits.map((limit) => (
                        <tr key={limit.id}>
                          <td>{limit.parameter}</td>
                          <td>
                            <code className="kf-quant-code">{limit.constraint.raw}</code>
                          </td>
                          <td className="kf-num">{formatCanonicalSi(limit.constraint)}</td>
                          <td>
                            {formatAssertionLabel(limit.assertionStatus) ? (
                              <AssertionPill status={limit.assertionStatus} />
                            ) : (
                              <span className="kf-pill kf-pill--muted">Active</span>
                            )}
                          </td>
                          <td>
                            <CitationChips citations={limit.citations} inspect={inspect} limit={2} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {inv.extractedParameters.length > 0 && (
              <div className="kf-subcard">
                <h4>Extracted form &amp; metadata parameters ({inv.extractedParameters.length})</h4>
                <dl className="kf-param-grid">
                  {visibleParams.map((param, idx) => (
                    <div key={`${param.sourceId}-${param.label}-${idx}`} className="kf-param-card">
                      <dt>{param.label}</dt>
                      <dd>{param.value}</dd>
                      <CitationChips citations={param.citations} inspect={inspect} limit={1} />
                    </div>
                  ))}
                </dl>
                {inv.extractedParameters.length > 12 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowAllParams((prev) => !prev)}
                  >
                    {showAllParams
                      ? 'Show fewer parameters'
                      : `Show all ${inv.extractedParameters.length} parameters`}
                  </Button>
                )}
              </div>
            )}

            {inv.extractedTables.length > 0 && (
              <div className="kf-subcard">
                <h4>
                  <Table2 aria-hidden="true" style={{ display: 'inline', width: 14, height: 14, marginRight: 5 }} />
                  Recovered tables &amp; arithmetic audit ({inv.extractedTables.length})
                </h4>
                <div className="kf-table-wrap">
                  <table className="kf-table">
                    <thead>
                      <tr>
                        <th>Source</th>
                        <th>Pages</th>
                        <th>Size</th>
                        <th>Headers</th>
                        <th>Arithmetic audit</th>
                        <th>Provenance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {inv.extractedTables.map((tbl) => (
                        <tr key={tbl.tableId}>
                          <td>{tbl.sourceName}</td>
                          <td className="kf-num">
                            {tbl.pages.length > 0 ? tbl.pages.map((p) => `p.${p}`).join(', ') : '—'}
                          </td>
                          <td className="kf-num">
                            {tbl.rowCount}×{tbl.colCount}
                          </td>
                          <td>
                            {tbl.headers.slice(0, 5).join(', ')}
                            {tbl.headers.length > 5 ? ', …' : ''}
                          </td>
                          <td>
                            <span
                              className={`kf-pill kf-pill--${tbl.arithmeticPassed ? 'success' : 'danger'}`}
                            >
                              {tbl.arithmeticPassed ? 'Arithmetic passed' : 'Arithmetic mismatch'}
                            </span>
                          </td>
                          <td>
                            <CitationChips citations={tbl.citations} inspect={inspect} limit={1} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        )}

        {/* f) Anomalies, Cross-Document Conflicts & HITL Verification Queue */}
        {show('risks') && (
          <section className="kf-section" aria-labelledby={`${tabPrefix}-risks`}>
            <div className={`kf-section-head${risksTotal > 0 ? ' kf-section-head--warn' : ''}`}>
              <h3 id={`${tabPrefix}-risks`}>
                <AlertTriangle aria-hidden="true" />
                Anomalies, conflicts &amp; HITL verification queue
              </h3>
              <span className={`kf-pill kf-pill--${risksTotal > 0 ? 'warning' : 'success'}`}>
                {tele.deterministicValidation.passed} passed · {tele.deterministicValidation.failed} failed checks
              </span>
            </div>

            {risksTotal === 0 ? (
              <div className="kf-clear-state">
                <CheckCircle2 aria-hidden="true" />
                <div>
                  <strong>No anomalies, cross-document conflicts, or mandatory HITL blockers detected.</strong>{' '}
                  All {tele.deterministicValidation.passed} deterministic validation checks passed and meet
                  auto-accept criteria.
                </div>
              </div>
            ) : (
              <div className="kf-risk-stack">
                {/* Deterministic Table Arithmetic Audit Failures */}
                {ac.arithmeticFailures.length > 0 && (
                  <div className="kf-subcard">
                    <h4>Table arithmetic audit failures ({ac.arithmeticFailures.length})</h4>
                    {ac.arithmeticFailures.map((failure, idx) => (
                      <article
                        key={`${failure.tableId}-${failure.summaryRowIndex}-${failure.colIndex}-${idx}`}
                        className="kf-alert-card"
                        data-priority="error"
                      >
                        <div className="kf-alert-head">
                          <span className="kf-pill kf-pill--danger">{failure.kind}</span>
                          <span className="kf-alert-title">{failure.label}</span>
                        </div>
                        <p className="kf-alert-detail">
                          Expected <strong>{failure.expectedValue}</strong>, reported{' '}
                          <strong>{failure.reportedValue}</strong> (delta {failure.delta})
                        </p>
                        <CitationChips citations={failure.citations} inspect={inspect} limit={3} />
                      </article>
                    ))}
                  </div>
                )}

                {/* Cross-Document Numeric / Polarity Contradictions */}
                {ac.crossDocConflicts.length > 0 && (
                  <div className="kf-subcard">
                    <h4>Cross-document &amp; polarity conflicts ({ac.crossDocConflicts.length})</h4>
                    {ac.crossDocConflicts.map((conflict) => (
                      <article
                        key={conflict.id}
                        className="kf-alert-card"
                        data-priority={conflict.severity}
                      >
                        <div className="kf-alert-head">
                          <span
                            className={`kf-pill kf-pill--${conflict.severity === 'error' ? 'danger' : conflict.severity === 'warning' ? 'warning' : 'primary'}`}
                          >
                            {conflict.code.replace(/-/g, ' ')}
                          </span>
                          <span className="kf-alert-title">{conflict.message}</span>
                        </div>
                        <CitationChips citations={conflict.citations} inspect={inspect} limit={4} />
                      </article>
                    ))}
                  </div>
                )}

                {/* Isolation Forest Structural / OCR Anomalies + Local-DIFFI Reason Codes */}
                {ac.structuralAnomalies.length > 0 && (
                  <div className="kf-subcard">
                    <h4>Isolation Forest anomalies &amp; Local-DIFFI attributions ({ac.structuralAnomalies.length})</h4>
                    {ac.structuralAnomalies.map((anomaly) => (
                      <article
                        key={anomaly.id}
                        className="kf-alert-card"
                        data-priority={anomaly.severity}
                      >
                        <div className="kf-alert-head">
                          <span
                            className={`kf-pill kf-pill--${anomaly.severity === 'critical' ? 'danger' : anomaly.severity === 'high' ? 'warning' : 'primary'}`}
                          >
                            {anomaly.severity} · {anomaly.targetKind}
                          </span>
                          <span className="kf-pill kf-pill--muted">
                            Anomaly score {anomaly.anomalyScore.toFixed(2)}
                          </span>
                          <span className="kf-alert-title">{anomaly.summary}</span>
                        </div>

                        {anomaly.topAttributions.length > 0 && (
                          <div className="kf-diffi-list" aria-label="Local-DIFFI feature attributions">
                            {anomaly.topAttributions.map((attr) => (
                              <div key={attr.feature} className="kf-diffi-row">
                                <div className="kf-diffi-top">
                                  <span>{attr.feature}</span>
                                  <span className="kf-num">
                                    {pct(attr.importance)} weight · z={attr.zScore.toFixed(1)}
                                  </span>
                                </div>
                                <div className="kf-diffi-meter" aria-hidden="true">
                                  <span style={{ width: `${Math.max(6, Math.round(attr.importance * 100))}%` }} />
                                </div>
                                <span className="kf-alert-detail">{attr.message}</span>
                              </div>
                            ))}
                          </div>
                        )}

                        <CitationChips citations={anomaly.citations} inspect={inspect} limit={3} />
                      </article>
                    ))}
                  </div>
                )}

                {/* Prioritized Human-in-the-Loop (HITL) Verification Queue */}
                {sortedHitl.length > 0 && (
                  <div className="kf-subcard">
                    <h4>Human-in-the-Loop (HITL) verification queue ({sortedHitl.length})</h4>
                    {sortedHitl.map((item) => (
                      <article
                        key={item.id}
                        className="kf-alert-card"
                        data-priority={item.priority}
                      >
                        <div className="kf-alert-head">
                          <span className={`kf-pill kf-pill--${riskTone(item.priority)}`}>
                            {item.priority}
                          </span>
                          <span className="kf-pill kf-pill--muted">{ROUTE_LABELS[item.route]}</span>
                          <span className="kf-pill kf-pill--muted">
                            {pct(item.calibratedProbability)} conf. · risk {item.expectedRisk.toFixed(2)}
                          </span>
                          <span className="kf-alert-title">{item.title}</span>
                        </div>
                        <p className="kf-alert-detail">{item.actionRequired}</p>
                        <ReasonCodeChips codes={item.reasonCodes} />
                        <CitationChips citations={item.citations} inspect={inspect} limit={3} />
                      </article>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tele.deterministicValidation.checks.length > 0 && (
              <details>
                <summary>
                  Deterministic validation ledger ({tele.deterministicValidation.passed}/
                  {tele.deterministicValidation.checks.length} passed)
                </summary>
                <ul className="kf-claim-list" style={{ marginTop: 8 }}>
                  {tele.deterministicValidation.checks.map((check) => (
                    <li key={check.name} className="kf-claim-item">
                      <span className={`kf-pill kf-pill--${check.passed ? 'success' : 'danger'}`}>
                        {check.passed ? 'Passed' : 'Failed'}
                      </span>{' '}
                      <strong>{check.name}</strong> — {check.detail}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>
        )}
      </div>
    </section>
  );
}
