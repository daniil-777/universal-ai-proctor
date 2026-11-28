import { key, prerequisiteList } from "./language.js";

function incompatibleChoices(left, right) {
  const fallback = (value) => /^(?:otherwise|else)\b/iu.test(value || "");
  if (fallback(left) || fallback(right)) return true;
  const answer = (value) => /^(?:(.*?)\s*—\s*)?(yes|no)$/iu.exec(key(value || ""));
  const a = answer(left), b = answer(right);
  return !!(a && b && a[1] === b[1] && a[2] !== b[2]);
}

/**
 * Evaluate explicit prerequisites and guards against *operator-supplied* state.
 * Straight numbered ordering is advisory. Where a stage has alternative incoming
 * routes, one completed upstream stage and its accepted guard suffice. A missing
 * route, a pending review or an unmet mandatory prerequisite keeps it ineligible.
 * Check IDs are scoped to this immutable graph. Reset them when replacing a graph.
 */
export function assessStageReadiness(graph, completedIds = [], options = {}) {
  const complete = new Set(completedIds), evaluate = prepareReadiness(graph, options);
  return graph.stages.map(stage => evaluate(stage, complete));
}

function prepareReadiness(graph, options) {
  const reviewed = new Set(options.reviewedStageIds), accepted = new Set(options.acceptedConditions);
  const names = new Map(graph.stages.map((s) => [s.id, s.title]));
  const guardByStage = new Map(graph.stages.map((s) => [s.id, s.conditions]));
  const incoming = new Map(graph.stages.map((s) => [s.id, []]));
  const outgoing = new Map(graph.stages.map((s) => [s.id, []]));
  graph.edges.forEach((edge, i) => {
    const ownGuard = guardByStage.get(edge.to)?.findIndex((v) => key(v) === key(edge.condition || "")) ?? -1;
    const record = { ...edge, checkId: ownGuard >= 0 ? edge.to + "-guard-" + (ownGuard + 1) : "edge-" + (i + 1) };
    incoming.get(edge.to)?.push(record); outgoing.get(edge.from)?.push(record);
  });
  return (stage, complete) => {
    // "Return to Step 1" is a re-entry instruction. It cannot be a prerequisite
    // for entering Step 1 for the first time.
    const inbound = (incoming.get(stage.id) || []).filter((edge) => !edge.repeat);
    const required = inbound.filter((e) => e.kind === "prerequisite");
    const conditional = inbound.filter((e) => e.kind === "conditional");
    const checks = [], reasons = [], waiting = new Set(), alternatives = new Map();
    let needsDecision = false, needsReview = false;
    const check = (id, label, kind, from) => {
      const control = { id, label, kind, accepted: accepted.has(id) };
      if (from) control.from = from;
      checks.push(control);
      return control.accepted;
    };
    for (const edge of required) {
      if (edge.anyOf) {
        if (!alternatives.has(edge.anyOf)) alternatives.set(edge.anyOf, []);
        alternatives.get(edge.anyOf).push(edge.from);
      } else if (!complete.has(edge.from)) waiting.add(edge.from);
    }
    const pendingAlternatives = [...alternatives.values()].filter((ids) => !ids.some((id) => complete.has(id)));
    const unresolved = graph.issues.filter((issue) => issue.stageIds.includes(stage.id));
    // Numeric IDs can repeat across files. A partially unresolved numeric list still
    // needs an explicit human check after reviewing the valid prerequisite edges.
    const unresolvedPrereq = unresolved.some((issue) => issue.code === "unresolved-reference" || issue.code === "ambiguous-prerequisite");
    stage.prerequisites.forEach((text, i) => {
      const pureReference = !unresolvedPrereq && (
        (!!prerequisiteList(text) && required.length > 0) ||
        required.some((e) => key(names.get(e.from) || "") === key(text))
      );
      if (!pureReference && !check(stage.id + "-requirement-" + (i + 1), text, "prerequisite")) needsDecision = true;
    });
    stage.conditions.forEach((text, i) => {
      const temporal = /^(?:after|once)\s+(.+)$/iu.exec(text);
      const handled = temporal && !!prerequisiteList(temporal[1]) && required.length && !unresolvedPrereq;
      if (!handled && !check(stage.id + "-guard-" + (i + 1), text, "condition")) needsDecision = true;
    });

    // A conditional destination can also have a documented unconditional incoming
    // path. Waiting for *every* predecessor would incorrectly serialize alternatives.
    if (conditional.length) {
      const routes = inbound.filter((e) => e.kind !== "prerequisite");
      let open = routes.some((e) => e.kind === "sequence" && complete.has(e.from));
      for (const edge of conditional) {
        const label = edge.condition || "Confirm this branch";
        // A numbered conditional step already exposes its own guard. Reuse it so
        // one decision is enough to unlock the step and its incoming condition.
        const ownCheck = checks.find((c) => c.kind === "condition" && key(c.label) === key(label));
        const ok = ownCheck ? ownCheck.accepted : check(edge.checkId, label, "branch", edge.from);
        if (complete.has(edge.from) && ok) open = true;
        if (ok) {
          const siblings = outgoing.get(edge.from).filter((e) => e.kind === "conditional" && e.checkId !== edge.checkId);
          const competing = siblings.some((e) => accepted.has(e.checkId) && incompatibleChoices(e.condition, edge.condition));
          if (competing) { needsReview = true; reasons.push("Select one of the mutually exclusive outcomes for this decision."); }
        }
      }
      if (!open) {
        if (routes.some((e) => complete.has(e.from))) needsDecision = true;
        else pendingAlternatives.push([...new Set(routes.map((route) => route.from))]);
      }
    }
    if (stage.review && !reviewed.has(stage.id)) {
      needsReview = true;
      reasons.push(...(unresolved.length ? unresolved.slice(0, 3).map((i) => i.message) : ["Review the stage against its source evidence."]));
    }
    if (waiting.size) reasons.push("Waiting for " + [...waiting].map((id) => names.get(id) || id).join(", ") + ".");
    for (const ids of pendingAlternatives) {
      if (ids.length > 1) reasons.push("Waiting for one of " + ids.map((id) => names.get(id) || id).join(", ") + ".");
      else if (!waiting.has(ids[0])) reasons.push("Waiting for " + (names.get(ids[0]) || ids[0]) + ".");
      for (const id of ids) waiting.add(id);
    }
    if (needsDecision) reasons.push("Confirm the applicable conditions or prerequisites.");
    const status = complete.has(stage.id) ? "complete" : needsReview ? "review" : waiting.size ? "waiting" : needsDecision ? "decision" : "ready";
    return { stageId: stage.id, status, eligible: status === "ready", checks, reasons: status === "complete" ? [] : reasons, waitingFor: [...waiting] };
  };
}

/** Replay existing operator events against the evidence available at each video
 * time. Stable ordering breaks ties for a paused video or a session without media.
 * Only the operator can create a confirmation. Revalidation can only remove one. */
export function retainEligibleConfirmations(graph, history, options = {}) {
  const evaluate = prepareReadiness(graph, options), stages = new Map(graph.stages.map(s => [s.id, s]));
  const complete = new Set(), kept = new Set();
  const chronological = [...history].sort((a,b) => (a.seconds ?? -1) - (b.seconds ?? -1));
  for (const event of chronological) {
    const stage = stages.get(event.stageId);
    if (stage && evaluate(stage, complete).eligible) {
      complete.add(stage.id);
      kept.add(event);
    }
  }
  return history.filter(event => kept.has(event));
}
