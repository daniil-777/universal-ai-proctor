import { key } from "./language.js";
import { compatible, fieldKey, matchPlan } from "./identity.js";
import { addWitness, readSource, rowKeys } from "./read-source.js";

const MAX_STAGES = 100; // Same public limit as Cueveris's editable workflow.
const MAX_EDGES = 1000, MAX_ISSUES = 250;
const unique = (values) => [...new Set(values)];

/**
 * Tarjan's strongly connected components, bounded by MAX_STAGES vertices.
 * Both an intentional return path and conflicting written orders require human
 * interpretation. Neither can be silently linearized for live guidance.
 */
function cyclicGroups(stages, edges) {
  const adjacent = new Map(stages.map((s) => [s.id, []]));
  for (const edge of edges) adjacent.get(edge.from).push(edge.to);
  const indexes = new Map(), lows = new Map(), stack = [], active = new Set(), groups = [];
  let index = 0;
  function visit(id) {
    indexes.set(id, index); lows.set(id, index++);
    stack.push(id); active.add(id);
    for (const next of adjacent.get(id)) {
      if (!indexes.has(next)) { visit(next); lows.set(id, Math.min(lows.get(id), lows.get(next))); }
      else if (active.has(next)) lows.set(id, Math.min(lows.get(id), indexes.get(next)));
    }
    if (lows.get(id) !== indexes.get(id)) return;
    const group = [];
    let member;
    do { member = stack.pop(); active.delete(member); group.push(member); } while (member !== id);
    if (group.length > 1 || adjacent.get(id).includes(id)) groups.push(group);
  }
  for (const stage of stages) if (!indexes.has(stage.id)) visit(stage.id);
  return groups;
}

function mergeContent(stage, members, issue) {
  stage.methods = unique(members.map((m) => m.origin));
  for (const item of members) {
    for (const cite of item.citations) addWitness(stage.citations, cite);
    for (const [field, list] of Object.entries(item.evidence)) {
      stage.evidence[field] ||= [];
      for (const cite of list) addWitness(stage.evidence[field], cite);
    }
    stage.review ||= item.review;
  }
  stage.conditions = unique(members.flatMap((item) => item.conditions));
  stage.prerequisites = unique(members.flatMap((item) => item.prerequisites));
  let corroborated = false;
  for (const field of rowKeys.filter((name) => name !== "step")) {
    const versions = new Map();
    for (const item of members) {
      const value = item.row[field];
      if (!value) continue;
      const identity = fieldKey(value);
      if (versions.has(identity)) corroborated = true;
      else versions.set(identity, { value, citations: [] });
      for (const cite of item.evidence[field] || []) addWitness(versions.get(identity).citations, cite);
    }
    if (versions.size <= 1) stage.row[field] = versions.values().next().value?.value || "";
    else {
      // A quantity, polarity or unit can change the meaning. Keep both cited
      // source passages, and leave the editable field empty until the reviewer picks.
      stage.alternatives[field] = [...versions.values()];
      stage.row[field] = "";
      stage.review = true;
      issue("field-disagreement", "Sources give different " + field + " for “" + stage.title + "”. Review the cited versions.", [...versions.values()].flatMap((version) => version.citations.slice(0, 1)), [stage.id]);
    }
  }
  if (members.length > 1 && !corroborated && !Object.keys(stage.alternatives).length) {
    stage.review = true;
    issue("check-merge", "Sources share the stage name “" + stage.title + "”. Check that it names the same operation in each source.", members.map((m) => m.evidence.step[0]).slice(0, 8), [stage.id]);
  }
}

/**
 * Build an evidence-grounded process graph in memory. Each source has its own step
 * number namespace. The stage array gives display order; only edges express flow.
 * There are no filesystem, network, model or platform dependencies.
 * @param {readonly import("./index.js").WorkflowSource[]} sources
 * @returns {import("./index.js").ProcessGraph}
 */
export function buildProcessGraph(sources) {
  const stages = [], edges = [], issues = [], principleMap = new Map();
  const issue = (code, message, citations, stageIds = [], severity = "warning") => {
    if (issues.length < MAX_ISSUES) issues.push({ code, severity, message, citations, stageIds: unique(stageIds) });
    else if (issues.length === MAX_ISSUES) issues.push({ code: "issue-limit", severity: "warning", message: "More issues exist. Split the sources and review smaller groups.", stageIds: [], citations: [] });
  };
  const ids = new Set();
  const documents = sources.map((source) => {
    if (!source.id || !source.name || !Array.isArray(source.blocks) || ids.has(source.id))
      throw new TypeError("Each workflow source requires a unique id, a name and an array of blocks.");
    ids.add(source.id);
    return readSource(source);
  });
  const occurrences = documents.flatMap((doc) => doc.occurrences);
  const plan = matchPlan(occurrences);
  const groups = new Map(), byTitle = new Map(), mapped = new Map();
  let stageOverflow = false;
  for (const item of occurrences) {
    const title = key(item.row.step);
    const named = byTitle.get(title) || [];
    if (plan.ambiguous.has(item)) continue;
    const pairable = plan.pairable.has(title);
    const candidate = pairable && named.find((stage) => groups.get(stage).every((member) => compatible(member, item)));
    let stage = candidate;
    if (!stage) {
      if (stages.length >= MAX_STAGES) {
        if (!stageOverflow) issue("stage-limit", "Only the first 100 distinct stages fit the editable guide. Split this collection to review the rest.", item.evidence.step, []);
        stageOverflow = true; continue;
      }
      stage = {
        id: "stage-" + (stages.length + 1), title: item.row.step, row: { ...item.row },
        conditions: [], prerequisites: [], citations: [], evidence: {}, alternatives: {}, review: item.review,
      };
      if (pairable && named.length) {
        const earlier = named[0];
        issue("different-guards", "Stages named “" + stage.title + "” have different conditions or prerequisites and need separate review.", [...groups.get(earlier)[0].evidence.step.slice(0, 1), ...item.evidence.step.slice(0, 1)], [earlier.id, stage.id]);
        earlier.review = true; stage.review = true;
      }
      stages.push(stage); groups.set(stage, []); named.push(stage); byTitle.set(title, named);
    }
    groups.get(stage).push(item); mapped.set(item, stage);
  }
  for (const [unassigned, possible] of plan.ambiguous) {
    const affected = unique(possible.map((member) => mapped.get(member)).filter(Boolean));
    for (const stage of affected) stage.review = true;
    issue("ambiguous-supplement", "A source omits the conditions that distinguish variants of “" + unassigned.row.step + "”. Review the unassigned source.", [...unassigned.citations.slice(0, 1), ...possible.map((p) => p.evidence.step[0]).slice(0, 4)], affected.map((s) => s.id));
  }
  for (const [stage, members] of groups) mergeContent(stage, members, issue);
  const stageById = new Map(stages.map((stage) => [stage.id, stage]));
  const edgeByKey = new Map();
  let edgeOverflow = false;
  for (const doc of documents) {
    for (const observation of doc.issues)
      issue(observation.code, observation.message, observation.citations, observation.occurrences.map((o) => mapped.get(o)?.id).filter(Boolean), observation.severity);
    for (const p of doc.principles) {
      const id = key(p.text);
      if (!principleMap.has(id)) principleMap.set(id, { text: p.text, citations: [] });
      for (const cite of p.citations) addWitness(principleMap.get(id).citations, cite);
    }
    const ordinals = new Map(), labels = new Map();
    for (const item of doc.occurrences) {
      const stage = mapped.get(item);
      if (!stage) continue;
      const add = (map, name) => {
        if (!map.has(name)) map.set(name, new Set());
        map.get(name).add(stage);
      };
      if (item.ordinal) add(ordinals, item.ordinal);
      add(labels, key(item.row.step));
    }
    function resolve(ref) {
      if (ref.row) return mapped.has(ref) ? [mapped.get(ref)] : [];
      if (ref.ordinal) return [...(ordinals.get(ref.ordinal) || [])];
      const label = key(ref.label);
      return [...(labels.get(label) || byTitle.get(label) || [])];
    }
    for (const rel of doc.relations) {
      const from = resolve(rel.from), to = resolve(rel.to);
      if (from.length !== 1 || to.length !== 1) {
        if ((rel.from.optional && !from.length) || (rel.to.optional && !to.length)) continue;
        const uncertain = from.length !== 1 ? rel.from : rel.to;
        const label = uncertain.ordinal ? "step " + uncertain.ordinal : uncertain.label || "a stage";
        const affected = unique([...from, ...to]);
        for (const stage of affected) stage.review = true;
        issue("unresolved-reference", "The reference to “" + label + "” in " + doc.source.name + " has no unique stage.", rel.citations, affected.map((s) => s.id));
        continue;
      }
      const edge = { from: from[0].id, to: to[0].id, kind: rel.kind, citations: [], review: rel.review };
      if (rel.condition) edge.condition = rel.condition;
      if (rel.repeat) edge.repeat = true;
      if (rel.anyOf) edge.anyOf = rel.anyOf;
      const edgeKey = JSON.stringify([edge.from, edge.to, edge.kind, key(edge.condition || ""), !!edge.repeat, edge.anyOf || ""]);
      if (!edgeByKey.has(edgeKey)) {
        if (edges.length >= MAX_EDGES) {
          if (!edgeOverflow) issue("edge-limit", "This collection exceeds the relationship limit. Review shorter sections.", rel.citations);
          edgeOverflow = true; continue;
        }
        edgeByKey.set(edgeKey, edge); edges.push(edge);
      }
      const stored = edgeByKey.get(edgeKey);
      stored.review ||= rel.review;
      if (rel.review && !rel.sourceOrder) { from[0].review = true; to[0].review = true; }
      for (const cite of rel.citations) addWitness(stored.citations, cite);
    }
  }
  for (const group of cyclicGroups(stages, edges)) {
    const members = new Set(group);
    const internal = edges.filter((edge) => members.has(edge.from) && members.has(edge.to));
    for (const edge of internal) edge.review = true;
    for (const id of group) stageById.get(id).review = true;
    const sources = new Set(internal.flatMap((e) => e.citations.map((c) => c.sourceId)));
    const conflict = sources.size > 1 && internal.every((edge) => edge.kind !== "conditional");
    issue(conflict ? "order-disagreement" : "cycle",
      conflict ? "Sources give competing stage orders. Resolve the order before using this sequence." : "This process has a return path. Review the repeat or exit condition.",
      internal.flatMap((edge) => edge.citations.slice(0, 1)).slice(0, 8), group);
  }
  const principleEvidence = [...principleMap.values()];
  for (const p of principleEvidence) {
    const negative = /^(?:never|do not|don['’]t)\s+(.+)$/iu.exec(p.text);
    if (!negative) continue;
    for (const stage of byTitle.get(key(negative[1])) || []) {
      stage.review = true;
      issue("prohibited-action", "A source explicitly prohibits the named action “" + stage.title + "”. Resolve the guidance before applying it.", [...stage.evidence.step.slice(0, 1), ...p.citations.slice(0, 1)], [stage.id]);
    }
  }
  return { stages, edges, issues, principles: principleEvidence.map((p) => p.text), principleEvidence, rows: stages.map((s) => s.row) };
}

export { assessStageReadiness, retainEligibleConfirmations } from "./readiness.js";
