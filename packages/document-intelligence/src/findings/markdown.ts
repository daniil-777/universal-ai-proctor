/**
 * Layer 5.5 — Markdown Proctor Supervision Brief Formatter.
 *
 * Exports a readable, citation-backed Markdown brief for human supervisors,
 * live proctors, and regulatory audit logs.
 *
 * Pure ES2022, deterministic, zero Node built-ins.
 */
import type { Citation } from '../workflow/index.js';
import type { CriteriaTreeNode, DocumentKeyFindings } from './types.ts';

/** Format a compact inline citation badge list (e.g. `[SOP.pdf p.2, Table.pdf p.1]`). */
function formatCitations(citations: readonly Citation[], maxCount = 3): string {
  if (citations.length === 0) return '';
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const cite of citations) {
    const label = `${cite.sourceName} p.${cite.page}`;
    if (seen.has(label)) continue;
    seen.add(label);
    if (labels.length < maxCount) {
      labels.push(label);
    }
  }
  const extra = seen.size - labels.length;
  const suffix = extra > 0 ? `, +${extra}` : '';
  return ` _(${labels.join('; ')}${suffix})_`;
}

/** Escape pipe characters for Markdown table cells. */
function mdCell(text: string): string {
  return text.replace(/\|/gu, '\\|').replace(/\r?\n/gu, ' ').trim();
}

/** Render a deterministic Boolean Criteria Decision Tree into indented Markdown lines. */
function renderCriteriaTreeLines(node: CriteriaTreeNode, depth = 0): string[] {
  const indent = '  '.repeat(depth);
  if (node.kind === 'gate') {
    const lines = [`${indent}- **[${node.operator}]** ${node.label}`];
    for (const child of node.children) {
      lines.push(...renderCriteriaTreeLines(child, depth + 1));
    }
    return lines;
  }
  const tag = node.nodeType === 'THRESHOLD' ? '[THRESHOLD]' : '[CHECK]';
  const quant = node.quantitative ? ` \`${node.quantitative.raw}\`` : '';
  return [`${indent}- ${tag} ${node.label}${quant}${formatCitations(node.citations, 2)}`];
}

/**
 * Format a schema-validated `DocumentKeyFindings` report as a structured,
 * citation-backed Markdown Proctor Supervision Brief.
 */
export function formatKeyFindingsMarkdown(findings: DocumentKeyFindings): string {
  const lines: string[] = [];
  const pct = (value: number) => `${Math.round(value * 100)}%`;

  // Header & Metadata
  lines.push(`# Proctor Supervision Brief — Key Findings`);
  lines.push('');
  lines.push(`> **${findings.executiveSummary.headline}**`);
  lines.push('');
  lines.push(
    `- **Generated:** ${findings.generatedAt} | **Schema:** v${findings.schemaVersion}`,
  );
  lines.push(
    `- **Document Archetypes:** ${findings.documentArchetypes.join(', ') || 'mixed-bundle'}`,
  );
  lines.push(
    `- **Quality Grade:** \`${findings.pipelineTelemetry.overallQualityGrade}\` | **Calibrated Confidence:** ${pct(findings.pipelineTelemetry.overallCalibratedConfidence)} | **Monitoring Mode:** \`${findings.proctorStrategy.monitoringMode}\``,
  );
  lines.push('');

  // 1. Executive Summary
  lines.push('## 1. Executive Summary');
  lines.push('');
  lines.push(findings.executiveSummary.overview);
  lines.push('');
  if (findings.executiveSummary.synthesisBullets.length > 0) {
    lines.push('### Key Grounded Takeaways');
    lines.push('');
    for (const bullet of findings.executiveSummary.synthesisBullets) {
      lines.push(`- ${bullet.text}${formatCitations(bullet.citations)}`);
    }
    lines.push('');
  }

  if (findings.executiveSummary.documents.length > 0) {
    lines.push('### Source Document Profiles');
    lines.push('');
    lines.push('| Document | Archetype | Pages | Quality | Est. CER | Stages | Tables | Fields | Prohibitions |');
    lines.push('| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |');
    for (const doc of findings.executiveSummary.documents) {
      lines.push(
        `| ${mdCell(doc.sourceName)} | \`${doc.detectedArchetype}\` | ${doc.pages} | ${doc.qualityGrade} | ${pct(doc.estimatedCer)} | ${doc.stagesContributed} | ${doc.tablesRecovered} | ${doc.fieldsExtracted} | ${doc.prohibitionsFound} |`,
      );
    }
    lines.push('');
  }

  // 2. Process Overview
  lines.push('## 2. Process Overview & Scope');
  lines.push('');
  const comp = findings.processOverview.estimatedComplexity;
  const cov = findings.processOverview.coverage;
  lines.push(
    `- **Topology:** \`${findings.processOverview.topology}\` | **Complexity:** \`${comp.score}\` (${comp.stageCount} stages, ${comp.gateCount} criteria gates, ${comp.branchCount} branches, ${comp.thresholdCount} thresholds, ${comp.prohibitionCount} prohibitions)`,
  );
  lines.push(
    `- **Coverage:** ${cov.documentCount} document(s), ${cov.totalPages} page(s), ${cov.totalBlocks} blocks, ${cov.tablesRecovered} table(s), ${cov.fieldsExtracted} extracted parameter(s), ${cov.entityCount} normalized entities`,
  );
  lines.push('');
  if (findings.processOverview.objective.length > 0) {
    lines.push('### Objective');
    for (const item of findings.processOverview.objective) {
      lines.push(`- ${item.text}${formatCitations(item.citations)}`);
    }
    lines.push('');
  }
  if (findings.processOverview.scope.length > 0) {
    lines.push('### Scope & Applicability');
    for (const item of findings.processOverview.scope) {
      lines.push(`- ${item.text}${formatCitations(item.citations)}`);
    }
    lines.push('');
  }
  if (findings.objectiveAndScope?.targetArtifacts?.length > 0) {
    lines.push(`- **Target Artifacts:** ${findings.objectiveAndScope.targetArtifacts.join(', ')}`);
    lines.push('');
  }
  if (findings.processOverview.exclusionsAndContext.length > 0) {
    lines.push('### Exclusions & Historical Context');
    for (const item of findings.processOverview.exclusionsAndContext) {
      lines.push(`- ${item.text}${formatCitations(item.citations)}`);
    }
    lines.push('');
  }

  // 3. Hazards & Mandatory Prohibitions
  lines.push('## 3. Hazards & Mandatory Prohibitions');
  lines.push('');
  if (findings.hazardsAndProhibitions.length === 0) {
    lines.push('_No explicit prohibitions or safety hazard directives detected._');
    lines.push('');
  } else {
    for (const item of findings.hazardsAndProhibitions) {
      const badge = item.severity.toUpperCase();
      const guard = item.conditionGuard ? ` _(Guard: ${item.conditionGuard})_` : '';
      const collision =
        item.collidesWithActiveStageIds.length > 0
          ? ` **[COLLIDES WITH STAGES: ${item.collidesWithActiveStageIds.join(', ')}]**`
          : '';
      lines.push(
        `- **[${badge} / ${item.category}]** ${item.text}${guard}${collision}${formatCitations(item.citations)}`,
      );
    }
    lines.push('');
  }

  // 4. Supervision Checkpoints & Boolean Criteria Decision Trees
  lines.push('## 4. Ordered Supervision Checkpoints & Boolean Criteria Trees');
  lines.push('');
  if (findings.supervisionCheckpoints.length === 0) {
    lines.push('_No structured checkpoints generated._');
    lines.push('');
  } else {
    for (const cp of findings.supervisionCheckpoints) {
      const hitlTag = cp.hitlRequired ? ' · **HITL Required**' : '';
      lines.push(
        `### ${cp.orderIndex + 1}. ${cp.title} (\`${cp.riskTier}\` · Conf ${pct(cp.calibratedConfidence)}${hitlTag})`,
      );
      lines.push('');
      lines.push(`${cp.summary.text}${formatCitations(cp.citations)}`);
      lines.push('');
      if (cp.observableVisualCues.length > 0) {
        lines.push(`- **Observable Visual Cues:** ${cp.observableVisualCues.join('; ')}`);
      }
      if (cp.timingWindow) {
        lines.push(`- **Timing Window:** \`${cp.timingWindow.raw}\`${formatCitations(cp.timingWindow.citations, 2)}`);
      }
      if (cp.requiredTools.length > 0) {
        lines.push(`- **Equipment / Tools:** ${cp.requiredTools.join(', ')}`);
      }
      if (cp.requiredActors.length > 0) {
        lines.push(`- **Roles / Actors:** ${cp.requiredActors.join(', ')}`);
      }
      lines.push('- **Boolean Pass/Fail Criteria Tree:**');
      lines.push(...renderCriteriaTreeLines(cp.criteriaTree.root, 1));
      lines.push('');
    }
  }

  // 5. Requirements Inventory
  lines.push('## 5. Requirements & Resources Inventory');
  lines.push('');
  const inv = findings.requirementsInventory;
  if (inv.actorsAndRoles.length > 0) {
    lines.push(
      `- **Actors & Roles:** ${inv.actorsAndRoles.map((a) => a.canonicalName).join(', ')}`,
    );
  }
  if (inv.equipmentAndMaterials.length > 0) {
    lines.push(
      `- **Equipment & Materials:** ${inv.equipmentAndMaterials.map((e) => e.canonicalName).join(', ')}`,
    );
  }
  if (inv.preconditions.length > 0) {
    lines.push('');
    lines.push('### Preconditions');
    for (const pre of inv.preconditions) {
      lines.push(`- ${pre.text}${formatCitations(pre.citations)}`);
    }
  }
  if (inv.quantitativeLimits.length > 0) {
    lines.push('');
    lines.push('### Quantitative Limits & Thresholds');
    lines.push('');
    lines.push('| Parameter | Specification | Canonical SI | Status | Citation |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const q of inv.quantitativeLimits) {
      const si =
        q.constraint.canonicalUnit && q.constraint.canonicalValue !== undefined
          ? `${Number(q.constraint.canonicalValue.toFixed(3))} ${q.constraint.canonicalUnit}`
          : q.constraint.canonicalUnit &&
              q.constraint.canonicalMin !== undefined &&
              q.constraint.canonicalMax !== undefined
            ? `[${Number(q.constraint.canonicalMin.toFixed(3))}, ${Number(q.constraint.canonicalMax.toFixed(3))}] ${q.constraint.canonicalUnit}`
            : '—';
      lines.push(
        `| ${mdCell(q.parameter)} | \`${mdCell(q.constraint.raw)}\` | ${mdCell(si)} | ${q.assertionStatus} | ${mdCell(formatCitations(q.citations, 2).replace(/^ _\(/u, '').replace(/\)_$/u, ''))} |`,
      );
    }
  }
  if (inv.extractedParameters.length > 0) {
    lines.push('');
    lines.push('### Extracted Form & Metadata Parameters');
    lines.push('');
    lines.push('| Field | Value | Source | Page |');
    lines.push('| --- | --- | --- | ---: |');
    for (const p of inv.extractedParameters.slice(0, 25)) {
      lines.push(`| ${mdCell(p.label)} | ${mdCell(p.value)} | ${mdCell(p.sourceName)} | ${p.page} |`);
    }
  }
  if (inv.extractedTables.length > 0) {
    lines.push('');
    lines.push('### Recovered Tables');
    lines.push('');
    lines.push('| Table | Source | Pages | Size | Headers | Arithmetic |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    for (const tbl of inv.extractedTables) {
      const pageList = tbl.pages.length > 0 ? tbl.pages.map((p) => `p.${p}`).join(', ') : '—';
      const headerPreview =
        tbl.headers.slice(0, 5).join(', ') + (tbl.headers.length > 5 ? ', …' : '');
      lines.push(
        `| ${mdCell(tbl.tableId)} | ${mdCell(tbl.sourceName)} | ${mdCell(pageList)} | ${tbl.rowCount}×${tbl.colCount} | ${mdCell(headerPreview)} | ${tbl.arithmeticPassed ? 'Passed' : 'Mismatch'} |`,
      );
    }
  }
  lines.push('');

  // 6. Anomalies, Conflicts & Deterministic Validation Alerts
  lines.push('## 6. Anomalies, Conflicts & Validation Alerts');
  lines.push('');
  const ac = findings.anomaliesAndConflicts;
  if (
    ac.crossDocConflicts.length === 0 &&
    ac.arithmeticFailures.length === 0 &&
    ac.structuralAnomalies.length === 0
  ) {
    lines.push('_Zero cross-document conflicts, arithmetic errors, or structural anomalies detected._');
    lines.push('');
  } else {
    if (ac.crossDocConflicts.length > 0) {
      lines.push('### Cross-Document & Polarity Conflicts');
      for (const c of ac.crossDocConflicts) {
        lines.push(`- **[${c.severity.toUpperCase()} / ${c.code}]** ${c.message}${formatCitations(c.citations)}`);
      }
      lines.push('');
    }
    if (ac.arithmeticFailures.length > 0) {
      lines.push('### Table Arithmetic Verification Failures');
      for (const f of ac.arithmeticFailures) {
        lines.push(
          `- **[ARITHMETIC / ${f.kind}]** ${f.label}: expected \`${f.expectedValue}\`, reported \`${f.reportedValue}\` (delta \`${f.delta}\`)${formatCitations(f.citations)}`,
        );
      }
      lines.push('');
    }
    if (ac.structuralAnomalies.length > 0) {
      lines.push('### Structural & OCR Anomalies');
      for (const a of ac.structuralAnomalies) {
        const reasons = a.topAttributions.map((r) => r.message).join('; ');
        lines.push(
          `- **[${a.severity.toUpperCase()} / ${a.targetKind} ${a.targetId}]** Score \`${a.anomalyScore.toFixed(2)}\` — ${a.summary}${reasons ? ` (${reasons})` : ''}${formatCitations(a.citations)}`,
        );
      }
      lines.push('');
    }
  }

  // 7. Prioritized HITL Verification Checklist
  lines.push('## 7. Human-in-the-Loop (HITL) Verification Checklist');
  lines.push('');
  if (findings.hitlChecklist.length === 0) {
    lines.push('_No mandatory HITL review items triggered — collection meets auto-accept thresholds._');
    lines.push('');
  } else {
    for (const item of findings.hitlChecklist) {
      const codes = item.reasonCodes.map((r) => `\`${r.code}\``).join(', ');
      lines.push(
        `- [ ] **[${item.priority.toUpperCase()}] ${item.title}** — ${item.actionRequired} _(Risk: ${item.expectedRisk.toFixed(2)}, Conf: ${pct(item.calibratedProbability)}${codes ? `, Reasons: ${codes}` : ''})_${formatCitations(item.citations)}`,
      );
    }
    lines.push('');
  }

  // 8. Proctor Supervision Strategy
  lines.push('## 8. Proctor Supervision Strategy');
  lines.push('');
  const strat = findings.proctorStrategy;
  lines.push(`**Monitoring Mode:** \`${strat.monitoringMode}\``);
  lines.push('');
  lines.push(strat.supervisionPlanNarrative);
  lines.push('');
  if (strat.preSessionReadinessGates.length > 0) {
    lines.push('### Pre-Session Readiness Gates');
    for (const gate of strat.preSessionReadinessGates) {
      lines.push(`- ${gate.text}${formatCitations(gate.citations)}`);
    }
    lines.push('');
  }
  if (strat.criticalWatchpoints.length > 0) {
    lines.push('### Critical Visual Watchpoints');
    for (const wp of strat.criticalWatchpoints.slice(0, 12)) {
      lines.push(`- **[${wp.category}]** ${wp.cue}${formatCitations(wp.citations, 2)}`);
    }
    lines.push('');
  }
  if (strat.mandatorySequenceInvariants.length > 0) {
    lines.push('### Mandatory Sequence & Branch Invariants');
    for (const invClaim of strat.mandatorySequenceInvariants) {
      lines.push(`- ${invClaim.text}${formatCitations(invClaim.citations)}`);
    }
    lines.push('');
  }
  if (strat.timingWindows.length > 0) {
    lines.push('### Timing Windows');
    for (const tw of strat.timingWindows) {
      lines.push(`- **${tw.stageTitle}:** \`${tw.raw}\`${formatCitations(tw.citations, 2)}`);
    }
    lines.push('');
  }
  if (strat.escalationAndStopConditions.length > 0) {
    lines.push('### Escalation & Stop-Work Conditions');
    for (const esc of strat.escalationAndStopConditions) {
      lines.push(
        `- **[${esc.severity.toUpperCase()}]** Trigger: ${esc.trigger} -> Action: ${esc.recommendedAction}${formatCitations(esc.citations, 2)}`,
      );
    }
    lines.push('');
  }

  // 9. Faithfulness & Telemetry Audit Ledger
  lines.push('## 9. Faithfulness & Pipeline Audit Ledger');
  lines.push('');
  const f = findings.faithfulness;
  const t = findings.pipelineTelemetry;
  lines.push(
    `- **Faithfulness:** ${f.entailedCount} entailed, ${f.partialCount} partial, ${f.downgradedToVerbatimCount} downgraded to verbatim, ${f.blockedContradictedCount} contradicted/blocked (out of ${f.totalClaimsEvaluated} evaluated claims)`,
  );
  lines.push(
    `- **Grounding Rate:** ${pct(f.exactCitationRate)} exact verbatim citations | **Mean Entailment:** ${pct(f.meanEntailmentProbability)} | **Zero Ungrounded Claims:** \`${f.zeroUngroundedClaims}\``,
  );
  lines.push(
    `- **Routing Breakdown:** ${t.routingBreakdown.autoAccept} auto-accept, ${t.routingBreakdown.hitlReview} HITL review, ${t.routingBreakdown.abstain} abstain | **Deterministic Validators:** ${t.deterministicValidation.passed} passed, ${t.deterministicValidation.failed} failed | **Runtime:** ${t.processingTimeMs.toFixed(1)} ms`,
  );

  return lines.join('\n');
}
