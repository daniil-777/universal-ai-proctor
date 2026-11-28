import {
  actionPhrase, fieldLine, forbiddenDestination, isConstraint, isMetadata, key, numberedHeading, orderedConnective,
  prerequisiteList, proceduralLabel, references, stageHeading, stageRef, transition, unmark,
} from "./language.js";
import { delimitedRecords, markdownCells, tableKeys } from "./tables.js";
import { tableDialect } from "./delimiter.js";
import { narrativeActivity } from "./activity.js";
import { interpretDiagrams } from "./diagrams.js";

export const rowKeys = ["step", "objective", "instruments", "actions", "criteria", "duration"];
export const limits = { step: 300, objective: 5000, instruments: 5000, actions: 15000, criteria: 15000, duration: 500 };
const MAX_LINES = 20_000, MAX_LINE_CHARS = 16_000, MAX_STAGES_PER_SOURCE = 150;
const MAX_WITNESSES = 120;
const sameWitness = (a, b) => a.sourceId === b.sourceId && a.blockId === b.blockId && a.start === b.start && a.end === b.end;
export function addWitness(target, value) {
  if (target.length < MAX_WITNESSES && !target.some((other) => sameWitness(other, value))) target.push(value);
}

function* physicalLines(source, warn) {
  let count = 0, clipped = false;
  for (const [i, block] of source.blocks.entries()) {
    const text = block.text;
    if (typeof text !== "string" || !text.trim()) continue;
    const base = {
      sourceId: source.id, sourceName: source.name, blockId: String(block.id ?? ("b" + (i + 1))),
      page: Number.isInteger(block.page) && block.page > 0 ? block.page : 1,
      method: block.method || (block.kind === "ocr" ? "ocr" : "native"),
    };
    if (Number.isFinite(block.confidence)) base.confidence = Math.max(0, Math.min(1, block.confidence));
    if (Array.isArray(block.bbox) && block.bbox.length === 4) base.bbox = block.bbox;
    let line = 1;
    // Keep offsets in the original JS string, including CRLF and surrogate pairs.
    for (const match of text.matchAll(/[^\r\n]+|\r\n|\r|\n/gu)) {
      if (/^[\r\n]/u.test(match[0])) { line++; continue; }
      if (++count > MAX_LINES) {
        warn("source-limit", "This source exceeds the local line limit. Split the document for a full review.", []);
        return;
      }
      const raw = match[0].slice(0, MAX_LINE_CHARS);
      const cite = { ...base, line, start: match.index, end: match.index + raw.length, quote: raw };
      if (raw.length < match[0].length && !clipped) {
        warn("line-limit", "An unusually long source line was shortened for processing.", [cite]); clipped = true;
      }
      const standalone = cite.method === "operator" && block.standalone !== false;
      yield { raw, cite, reviewOnly:base.method==="ocr" && block.recognizer==="trocr" && (base.confidence ?? 0)<.65, kind: block.kind || "text", role: block.role, stepNumber:block.stepNumber, cells: block.cells, inCells: !!block.cells, standalone };
    }
  }
}
function isLowReading(cite) {
  return cite.method !== "native" && cite.method !== "operator" && (cite.confidence === undefined || cite.confidence < 0.8);
}
/** A wrapped OCR line belongs to the same instruction only with page geometry
 * and a grammatical continuation. Keep every physical line as its own witness. */
function continuesInstruction(previous, next) {
  if (!next || next.reviewOnly || next.kind !== "text" || next.role || next.inCells ||
      next.cite.method !== "ocr" || next.cite.page !== previous.cite.page ||
      !/^\p{Ll}/u.test(next.raw.trim()) || /[.!?:;]\s*$/u.test(previous.raw) ||
      /[.!?]\s+\p{Lu}/u.test(next.raw) || isConstraint(next.raw) ||
      stageHeading(next.raw) || fieldLine(next.raw) || orderedConnective.test(next.raw)) return false;
  const a = previous.cite.bbox, b = next.cite.bbox;
  if (!a || !b) return false;
  const h = a[3]-a[1], k = b[3]-b[1], drop = (b[1]+b[3]-a[1]-a[3])/2;
  if (Math.min(h,k) <= 0 || Math.max(h,k) > 2*Math.min(h,k) ||
      Math.abs(b[0]-a[0]) > Math.min(.07, Math.max(h,k)) ||
      drop < .48*Math.min(h,k) || drop > 1.55*Math.max(h,k)) return false;
  if (/\b(?:to|the|a|an|of|with|for|into|from|before|after|until|that|and|or)\s*$/iu.test(previous.raw)) return true;
  return a[2]-a[0] > .55 && !actionPhrase(next.raw) && !narrativeActivity(next.raw);
}
function newRow(step) {
  return { step, objective: "", instruments: "", actions: "", criteria: "", duration: "" };
}
function orderAfter(first, second) {
  if (!first || !second || !/^\d+$/u.test(first) || !/^\d+$/u.test(second)) return false;
  return Number(second) === Number(first) + 1;
}

export function readSource(source) {
  const occurrences = [], relations = [], issues = [], principles = [];
  const limited = new Set();
  const warn = (code, message, citations, occurrences = []) => {
    if (issues.length < 160) issues.push({ code, message, severity: "warning", citations, occurrences });
  };
  const limit = (code, message, cites, stages = []) => {
    if (!limited.has(code)) { warn(code, message, cites, stages); limited.add(code); }
  };
  const items = Array.from(physicalLines(source, warn));
  const bareHeading = /^(?:step|stage|phase|task|checkpoint|schritt|étape|paso)\s*#?\s*(\d+(?:\.\d+)*)[:.)—–-]?$/iu;
  const hasExplicit = items.some(({ raw, kind, cite, reviewOnly }) => !reviewOnly && kind !== "caption" && cite.method !== "operator" && (!!stageHeading(raw) || bareHeading.test(unmark(raw))));
  const diagrams = [], prohibited = [];
  let current, field, schema, pendingHeading;
  const explicitOutgoing = new Set();
  const addStage = (title, citations, origin, ordinal) => {
    if (occurrences.length >= MAX_STAGES_PER_SOURCE) {
      limit("stage-limit", "This document exceeds the stage limit. Split it into shorter guides.", citations);
      return undefined;
    }
    const step = title.trim();
    if (!step) return undefined;
    const stage = {
      sourceId: source.id, ordinal, origin, row: newRow(step.slice(0, limits.step)),
      citations: [], evidence: { step: [] }, conditions: [], prerequisites: [],
      review: origin === "prose" || origin === "activity-tagger" || origin === "heading" || (origin === "diagram" && citations.some((c) => c.method !== "native")),
    };
    for (const cite of citations) {
      addWitness(stage.citations, cite); addWitness(stage.evidence.step, cite);
      stage.review ||= isLowReading(cite);
    }
    if (step.length > limits.step) {
      stage.review = true;
      limit("field-limit", "A field exceeds the editable guidance limit. Consult the cited passage.", citations, [stage]);
    }
    occurrences.push(stage);
    return stage;
  };
  const mark = (stage, name, citations) => {
    stage.evidence[name] ||= [];
    for (const cite of citations) {
      addWitness(stage.citations, cite); addWitness(stage.evidence[name], cite);
      stage.review ||= isLowReading(cite);
    }
  };
  const addRelation = (from, to, kind, condition, citations, attributes = {}) => {
    if (relations.length >= 2000) {
      limit("relation-limit", "This source exceeds the relationship limit. Review shorter sections.", citations);
      return;
    }
    relations.push({ from, to, kind, condition, citations, ...attributes, review: !!attributes.review || citations.some(isLowReading) });
  };
  // A routing sentence can have multiple alternatives separated by punctuation.
  const readJumps = (stage, value, citations) => {
    let found = false;
    for (const clause of value.split(/;|(?<=[.!?])\s+|,\s*(?=otherwise\b|else\b)/iu)) {
      const jump = transition(unmark(clause));
      if (!jump) continue;
      found = true;
      explicitOutgoing.add(stage);
      addRelation(stage, jump.to, jump.condition ? "conditional" : "sequence", jump.condition, citations, { repeat: jump.repeat });
    }
    return found;
  };
  const attach = (stage, name, value, citations) => {
    value = value.trim();
    if (!value) return;
    if (name === "principles" || name === "actions") {
      const target = forbiddenDestination(value);
      if (target) {
        if (stage) explicitOutgoing.add(stage);
        prohibited.push({ from: stage, to: target, citations });
      }
    }
    if (name === "principles") { principles.push({ text: value, citations }); return; }
    if (!stage) return;
    if (name === "next") {
      if (!readJumps(stage, value, citations)) {
        explicitOutgoing.add(stage);
        addRelation(stage, stageRef(value), "sequence", "", citations);
      }
      return;
    }
    mark(stage, name, citations);
    if (name === "conditions" || name === "prerequisites") {
      if (!stage[name].includes(value)) stage[name].push(value);
      if (name === "prerequisites") {
        const list = prerequisiteList(value);
        if (list?.ambiguous || (!list && /\bor\b/iu.test(value))) {
          stage.review = true;
          warn("ambiguous-prerequisite", "Review this alternative or compound prerequisite before proceeding.", citations, [stage]);
          return;
        }
        const ids = list?.ids || references(value);
        if (ids.length) {
          const anyOf = list?.any ? [source.id, citations[0].blockId, citations[0].line, value].join("/") : undefined;
          for (const ordinal of ids) addRelation({ ordinal }, stage, "prerequisite", "", citations, { anyOf });
        } else {
          // A prerequisite may be a world state. Only an exact unambiguous stage name creates an edge.
          for (const term of value.split(/\s*;\s*/u)) {
            const ref = stageRef(term);
            addRelation({ ...ref, optional: !ref.ordinal }, stage, "prerequisite", "", citations);
          }
        }
      }
    } else {
      const combined = stage.row[name] ? stage.row[name] + "\n" + value : value;
      stage.row[name] = combined.slice(0, limits[name]);
      if (combined.length > limits[name]) {
        stage.review = true;
        limit("field-limit", "A field exceeds the editable guidance limit. Consult the cited passage.", citations, [stage]);
      }
      if (name === "actions") readJumps(stage, value, citations);
    }
  };
  const recordCondition = (stage, value, citations) => {
    if (!value) return;
    attach(stage, "conditions", value, citations);
    const temporal = /^(after|before|once)\s+((?:step|stage|phase|task)\s+\d+(?:\.\d+)*)\b/iu.exec(value);
    if (temporal) {
      const ref = stageRef(temporal[2]);
      if (/^before$/iu.test(temporal[1])) addRelation(stage, ref, "prerequisite", "", citations);
      else addRelation(ref, stage, "prerequisite", "", citations);
    }
  };
  const consumeTable = (cells, citations) => {
    const header = tableKeys(cells);
    if (header) { schema = header; current = undefined; field = undefined; return; }
    if (!schema || cells.every((cell) => /^:?-+:?$/u.test(cell))) return;
    const values = {};
    schema.forEach((name, i) => { if (name && cells[i]) values[name] = cells[i].trim(); });
    let title = values.step || values.actions?.split("\n")[0];
    const idOnly = title && /^\d+(?:\.\d+)*$/u.test(title);
    if (idOnly) title = values.actions?.split("\n")[0] || values.objective;
    if (!title) { warn("table-row", "A process table row is missing its stage name or action.", citations); return; }
    // Native tables sometimes store the number and name together without punctuation.
    const numberedCell = /^(\d+)\s+(\p{L}.*)$/u.exec(title);
    const head = stageHeading(title) || numberedHeading(title) || (numberedCell && { ordinal: numberedCell[1], title: numberedCell[2] });
    const ordinal = values.ordinal || (idOnly ? values.step : head?.ordinal);
    current = addStage(head?.title || title, citations, "table", ordinal);
    field = undefined;
    if (!current) return;
    for (const name of ["objective", "instruments", "actions", "criteria", "duration", "principles", "prerequisites"]) {
      if (values[name]) attach(current, name, values[name], citations);
    }
    if (values.next) {
      const guard = values.conditions || "";
      explicitOutgoing.add(current);
      const jump = transition(values.next);
      addRelation(current, jump?.to || stageRef(values.next), guard || jump?.condition ? "conditional" : "sequence", guard || jump?.condition || "", citations, { repeat: jump?.repeat });
    } else recordCondition(current, values.conditions, citations);
  };
  const prose = (value, cite, witnesses = [cite]) => {
    const earlier = current;
    if (current && transition(value)) { attach(current, "actions", value, [cite]); return; }
    if (isConstraint(value)) { attach(current, "principles", value, [cite]); return; }
    const imperative = actionPhrase(value);
    const candidate = imperative || narrativeActivity(value);
    if (!candidate) return;
    current = addStage(candidate.title, witnesses, imperative ? "prose" : "activity-tagger");
    if (!current) return;
    attach(current, "actions", value, witnesses);
    recordCondition(current, candidate.condition, witnesses);
    if (earlier && imperative && earlier.origin !== "activity-tagger" && orderedConnective.test(value))
      addRelation(earlier, current, candidate.condition ? "conditional" : "sequence", candidate.condition, [cite]);
  };
  const isDelimited = /\.(?:csv|tsv)$/iu.test(source.name) && !items.some((item) => item.inCells);
  if (isDelimited) {
    const sample = items.slice(0, 64).map(item => item.raw).join("\n");
    const { delimiter, offset } = tableDialect(sample, /\.tsv$/iu.test(source.name));
    const start = offset ? sample.slice(0, offset).split("\n").length - 1 : 0;
    for (const row of delimitedRecords(items.slice(start), delimiter, warn)) consumeTable(row.cells, row.citations);
    if (!schema && items.length) warn("table-structure", "This table needs a stage or action column to supply a workflow.", [items[0].cite]);
  } else {
    const tableBlocks = new Map(), seenTableBlocks = new Set();
    for (const item of items) if (item.inCells) {
      if (!tableBlocks.has(item.cite.blockId)) tableBlocks.set(item.cite.blockId, []);
      tableBlocks.get(item.cite.blockId).push(item.cite);
    }
    let manualBlock;
    for (let index = 0; index < items.length; index++) {
      const item = items[index];
      const { raw, cite, kind } = item;
      if (manualBlock && cite.blockId !== manualBlock) { current = undefined; field = undefined; pendingHeading = undefined; }
      manualBlock = item.standalone ? cite.blockId : undefined;
      const text = unmark(raw);
      if (!text || item.reviewOnly) continue;
      // Printed page numbers can look like alternative step references (e.g. 1 / 2).
      // Use the page position and actual pagination so a real numbered choice survives.
      const box = cite.bbox;
      const folio = box && (box[1] >= .90 || box[3] <= .09) && /^(\d+)\s*\/\s*(\d+)$/u.exec(text);
      if (folio && Number(folio[1]) === cite.page && Number(folio[2]) === source.pages) continue;
      if (/^(?:references|bibliography|sources)\s*[:：]?$/iu.test(text)) {
        current = undefined;
        field = undefined;
        continue;
      }
      if (item.role==="figure-text" && !stageHeading(text) && !fieldLine(text)) continue;
      if (item.role === "field-label" || (item.role === "form-field" && !fieldLine(text) && !stageHeading(text))) {
        field = undefined;
        continue;
      }
      if (item.role === "activity") {
        current = addStage(text, [cite], "diagram");
        field = undefined;
        continue;
      }
      if (item.role === "procedure-step") {
        current = addStage(text, [cite], "native-step", item.stepNumber ? String(item.stepNumber) : undefined);
        field = undefined;
        if(current)attach(current,"actions",text,[cite]);
        continue;
      }
      if (["procedure-detail","procedure-check","procedure-prerequisite"].includes(item.role)) {
        if(current)attach(current,item.role==="procedure-check"?"criteria":item.role==="procedure-prerequisite"?"prerequisites":"actions",text,[cite]);
        continue;
      }
      if (item.inCells) {
        if (!seenTableBlocks.has(cite.blockId)) {
          consumeTable(item.cells, tableBlocks.get(cite.blockId));
          seenTableBlocks.add(cite.blockId);
        }
        continue;
      }
      if (kind === "diagram" || (!hasExplicit && !field && /(?:-+>|[→➜⟶])/u.test(text))) {
        // Resolve after all named stages are known, including headings below this figure.
        diagrams.push({ text, cite }); continue;
      }
      if (kind === "caption") continue;
      const isPipe = /\|.*\|/u.test(text) || (schema && text.includes("|")) || (text.includes("|") && tableKeys(markdownCells(text)));
      if (kind === "table" || raw.includes("\t") || isPipe) {
        const cells = raw.includes("\t") ? raw.split("\t").map((cell) => cell.trim()) : markdownCells(text);
        consumeTable(cells, [cite]); continue;
      }
      schema = undefined;
      const structured = stageHeading(text);
      const numbered = !hasExplicit && numberedHeading(text);
      const tag = fieldLine(text);
      const bare = bareHeading.exec(text);
      if (bare) { pendingHeading = { ordinal: bare[1], cite }; field = undefined; current = undefined; continue; }
      if (pendingHeading) {
        if (isMetadata(text) || (cite.method==='ocr' && isLowReading(cite))) continue;
        const pending = pendingHeading;
        pendingHeading = undefined;
        if (!structured && !tag && !isMetadata(text)) {
          current = addStage(text, [pending.cite, cite], "numbered", pending.ordinal);
          field = current ? "actions" : undefined;
          continue;
        }
        warn("missing-title", "A numbered heading has no readable stage name.", [pending.cite]);
      }
      const actionHeading = !tag && !hasExplicit && (kind === "heading" || /^#{1,6}\s/u.test(raw)) && proceduralLabel(text) && !isMetadata(text);
      if (structured || (numbered && proceduralLabel(numbered.title)) || actionHeading) {
        const head = structured || numbered;
        current = addStage(head?.title || text, [cite], head ? (head.ordinal ? "numbered" : "labeled") : "heading", head?.ordinal);
        field = current ? "actions" : undefined;
        if (current) {
          recordCondition(current, actionPhrase(current.row.step)?.condition, [cite]);
          if (isConstraint(current.row.step)) {
            current.review = true;
            attach(current, "principles", current.row.step, [cite]);
          }
        }
        continue;
      }
      if (numbered && (!current || !["criteria", "instruments", "principles"].includes(field))) {
        if (isConstraint(numbered.title)) attach(current, "principles", numbered.title, [cite]);
        field = undefined; current = undefined; continue;
      }
      if (tag) { field = tag.name; attach(current, field, tag.value, [cite]); continue; }
      if (kind === "heading" || /^#{1,6}\s/u.test(raw)) { field = undefined; current = undefined; continue; }
      if (isMetadata(text)) continue;
      if (field === "principles") { attach(current, field, text, [cite]); continue; }
      if (forbiddenDestination(text) || (!current && isConstraint(text))) { attach(current, "principles", text, [cite]); continue; }
      if (current && transition(text)) { attach(current, "actions", text, [cite]); continue; }
      if (current && field) {
        // Numbered sub-sections are part of their parent step, including after a duration field.
        if (/^\d+[A-Z]\s*[—–:-]\s*\S/iu.test(text)) field = "actions";
        if (isConstraint(text)) attach(current, "principles", text, [cite]);
        if (field === "criteria" && /^(?:if\b.*\b)?(?:do not|never)\b/iu.test(text)) continue;
        attach(current, field, text, [cite]);
        continue;
      }
      if (numbered || hasExplicit) continue;
      if (cite.method === "ocr" && kind === "text" && !item.role && actionPhrase(text) &&
          !/[.!?]\s+\p{Lu}/u.test(raw) && continuesInstruction(item,items[index+1])) {
        const lines = [item];
        let last = index;
        while (lines.length < 6 && continuesInstruction(lines.at(-1),items[last+1])) lines.push(items[++last]);
        const sentence = lines.map(line=>line.raw.trim()).join(" ");
        if (actionPhrase(sentence)) {
          prose(sentence,cite,lines.map(line=>line.cite));
          index = last;
          continue;
        }
      }
      for (const match of raw.matchAll(/[^.!?]+(?:[.!?](?!\s|$)[^.!?]*)*[.!?]?/gu)) {
        const sentence = unmark(match[0]);
        if (!sentence) continue;
        const start = cite.start + match.index;
        prose(sentence, { ...cite, start, end: start + match[0].length, quote: match[0] });
      }
    }
  }
  if (pendingHeading) warn("missing-title", "A numbered heading has no readable stage name.", [pendingHeading.cite]);
  const diagram = interpretDiagrams(diagrams), resolvedNodes = new Map();
  for (const node of diagram.nodes) {
    let ref = stageRef(node.label);
    if (!ref.ordinal) {
      const matches = occurrences.filter((s) => key(s.row.step) === key(node.label));
      if (matches.length === 1) {
        ref = matches[0];
        mark(ref, "step", node.citations);
      } else if (!matches.length && proceduralLabel(node.label)) ref = addStage(node.label, node.citations, "diagram") || ref;
    }
    resolvedNodes.set(node, ref);
  }
  for (const link of diagram.connections) {
    const from = resolvedNodes.get(link.from), to = resolvedNodes.get(link.to);
    if (from.row) explicitOutgoing.add(from);
    addRelation(from, to, link.condition ? "conditional" : "sequence", link.condition, link.citations, { review: link.citations.some((c) => c.method !== "native") });
  }
  for (const guard of diagram.guards) {
    const target = resolvedNodes.get(guard.node);
    if (target.row) recordCondition(target, guard.condition, guard.citations);
    else warn("unresolved-reference", "A decision branch has no identifiable activity.", guard.citations);
  }
  for (const issue of diagram.issues) {
    const affected = issue.nodes.map((n) => resolvedNodes.get(n)).filter((s) => s?.row);
    for (const stage of affected) stage.review = true;
    warn("ambiguous-gateway", issue.message, issue.citations, affected);
  }
  // An ordered list expresses a local sequence, not a universal prerequisite. Explicit
  // routing supersedes numbering on either side of a branch. Consecutive numbers
  // on mutually exclusive alternatives must never manufacture an edge or a join.
  const branchRefs = relations.filter((rel) => rel.kind === "conditional").map((rel) => rel.to);
  const branchObjects = new Set(branchRefs.filter((ref) => ref.row));
  const branchNumbers = new Set(branchRefs.flatMap((ref) => ref.ordinal ? [ref.ordinal] : []));
  for (const restriction of prohibited) {
    branchNumbers.add(restriction.to.ordinal);
    const affected = [restriction.from, ...occurrences.filter((s) => s.ordinal === restriction.to.ordinal)].filter(Boolean);
    for (const stage of affected) stage.review = true;
    warn("restricted-route", "A source restricts proceeding to step " + restriction.to.ordinal + ". Review the cited instruction.", restriction.citations, affected);
  }
  const branchNames = new Set(branchRefs.flatMap((ref) => ref.label ? [key(ref.label)] : []));
  const isBranch = (s) => branchObjects.has(s) || branchNumbers.has(s.ordinal) || branchNames.has(key(s.row.step));
  for (let i = 1; i < occurrences.length; i++) {
    const first = occurrences[i - 1], second = occurrences[i];
    if (!orderAfter(first.ordinal, second.ordinal) || explicitOutgoing.has(first) || first.conditions.length || isBranch(first) || isBranch(second)) continue;
    const guard = second.conditions.join(" / ");
    addRelation(first, second, guard ? "conditional" : "sequence", guard, [...first.evidence.step.slice(0, 1), ...second.evidence.step.slice(0, 1)], { sourceOrder: true });
  }
  if (!occurrences.length) warn("no-stages", "No supported process stages were identified in " + source.name + ".", items[0] ? [items[0].cite] : []);
  return { source, occurrences, relations, principles, issues };
}
