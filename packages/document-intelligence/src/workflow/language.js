/* A small, auditable grammar for explicit guide structure and English procedural prose.
 * Exact title matching intentionally retains digits, negation, units and punctuation.
 * The graph stores source wording. These recognizers only identify its role. */
export const key = (text) => text.normalize("NFC").trim().replace(/\s+/gu, " ").replace(/\.$/u, "").toLowerCase();
export const unmark = (text) => text.trim().replace(/^#{1,6}\s+|^(?:[-+*•●▪✔✓]|\[[ xX]\])\s+/u, "").replace(/^\*\*(.+?)\*\*(?=:|$)/u, "$1").trim();

const groups = {
  step: ["step", "stage", "phase", "task", "name", "title", "activity", "step name", "stage name", "schritt", "étape", "paso"],
  ordinal: ["id", "#", "no", "no.", "number", "step number", "step no", "step id", "sequence"],
  objective: ["objective", "goal", "aim", "purpose", "intent", "ziel", "objectif", "objetivo"],
  actions: ["action", "actions", "key actions", "surgeon action", "procedure", "instructions", "method", "operation", "handlung", "acciones"],
  instruments: ["instrument", "instruments", "tool", "tools", "equipment", "material", "materials", "instruments visible", "expected instruments", "werkzeug", "werkzeuge", "outils"],
  criteria: ["completion criteria", "completion criterion", "acceptance criteria", "success criteria", "criteria", "complete when", "done when", "expected result", "expected outcome", "checks", "mandatory 3 criteria", "abnahmekriterien", "critères"],
  duration: ["duration", "typical duration", "time", "dauer", "durée", "duración"],
  principles: ["principle", "principles", "safety", "safety principles", "warnings", "key warnings", "warning", "precautions", "caution", "notes on safety"],
  prerequisites: ["requires", "after", "depends on", "prerequisite", "prerequisites", "precondition", "preconditions", "dependencies", "voraussetzungen"],
  conditions: ["condition", "conditions", "if", "only if", "when", "branch condition", "guard", "trigger", "primary trigger"],
  next: ["next", "next step", "go to", "proceed to", "then"],
};
const fields = new Map(Object.entries(groups).flatMap(([name, aliases]) => aliases.map((alias) => [alias, name])));
export function fieldName(text) {
  return fields.get(key(text).replace(/_/g, " ").replace(/\s*\([^)]*\)\s*$/u, "").replace(/[:—–-]$/u, "").trim());
}
export function fieldLine(raw) {
  const line = unmark(raw);
  const colon = /^([^:]{1,48}):\s*(.*)$/u.exec(line);
  const name = fieldName(colon?.[1] ?? line);
  return name && name !== "step" && name !== "ordinal" ? { name, value: colon?.[2]?.trim() || "" } : undefined;
}
const marker = "(?:step|stage|phase|task|checkpoint|schritt|étape|paso)";
const heading = new RegExp("^" + marker + "\\s*([0-9]+(?:\\.[0-9]+)*)(?:\\s*[:.)—–-]\\s*|\\s+)(.+)$", "iu");
const unnumbered = new RegExp("^" + marker + "\\s*[:—–]\\s*(.+)$", "iu");
const numbered = /^(\d+(?:\.\d+)*)(?:[.)]\s+|\s+[-–—]\s+)(.+)$/u;
export function stageHeading(line) {
  const text = unmark(line);
  const named = unnumbered.exec(text);
  if (named) return { title: named[1].trim() };
  const match = heading.exec(text);
  if (!match || /^(?:is|was|must|should|before|after|depends on|and|or|to)\b/iu.test(match[2])) return undefined;
  return { ordinal: match[1], title: match[2].trim() };
}
export function numberedHeading(line) {
  const match = numbered.exec(unmark(line));
  return match && { ordinal: match[1], title: match[2].trim() };
}
const imperative = new Set(("accept activate add adjust align allow apply approve archive assemble attach bake balance blend boil bring brush build calibrate capture carry center change charge check choose clamp clean clear click close coat collect combine compare complete configure connect confirm copy cool count cover create cut deactivate deburr decide decode decrease degrease deliver detach determine discard disconnect disassemble display dispose document download drain draw drill dry empty enable engage enter ensure evaluate examine export extract fasten feed fill filter finish fit fold follow freeze gather gently get give grind group guide hand hang heat hold identify immerse increase initiate insert inspect install isolate keep label lay leave lift line load locate lock log lower lubricate mark match measure melt mix monitor mount move navigate note notify observe obtain open operate order organize pack pair pass pause peel perform pick place plug point position post pour preheat prepare press prime print probe process pull pump purchase purge push put raise read reap reassemble receive record recover reduce refit refrigerate register reject release remove rename repeat replace report reset restore retain retract retrieve return review rinse roll rotate route run sample save scan score seal secure select send separate serve set shake shape sharpen shift ship show shut sift sign sketch slide sort spread squeeze stack start stay steep step stir stop store submit supply support switch take tap tare tear test thread tighten tilt time tip toggle top trace track transfer translate transport trim turn twist unlock unpack unroll unseal unwrap update upload use validate verify view visit wait warm wash wear weigh wipe wire wrap write").split(" "));
const processNouns = /^(?:prepar(?:ation|ing)|intake|inspection|assembly|verification|packaging|packing|dispatch|release|approval|registration|calibration|cleaning|setup|set-up|quality control|sampling|collection|storage|review|handoff|delivery|processing|installation|disassembly|sorting|maintenance|mixing|measuring|testing|fastening|loading|unloading)\b/iu;
export const isConstraint = (text) => /^(?:never|avoid|do not|don['’]t|must not|always|only after|only if)\b/iu.test(text) || /\b(?:must|shall) not\b/iu.test(text);
export const isMetadata = (text) => /^(?:figure|fig\.|table|appendix|chapter|revision|version|page|contents|references?|copyright|source|publisher|film|example|sample document|author|date)\s*[:.\d\s-]/iu.test(text) || /^(?:https?:\/\/|www\.|©|guide id\s*:|draft\s*:|this document was generated\b)/iu.test(text);
export const temporal = /^(?:first|next|then|finally|lastly|subsequently|afterwards)\b[,;:]?\s+/iu;
export const orderedConnective = /^(?:next|then|finally|lastly|subsequently|afterwards)\b/iu;
export function actionPhrase(text) {
  let line = unmark(text).replace(temporal, "").replace(/^(?:carefully|gently|slowly|firmly|immediately)\s+/iu, "");
  const guard = /^(if|when|unless|once|after|before)\s+(.{1,220}?),\s*(?:then\s+)?(.+)$/iu.exec(line);
  if (guard) line = guard[3].trim();
  const actor = /^(?:(?:the|a|an)\s+)?(?:operator|technician|supervisor|worker|reviewer|clerk|inspector|user|team|you)\s+(?:must|shall|should)\s+(.+)$/iu.exec(line);
  if (actor) line = actor[1];
  const word = /^[\p{L}-]+/u.exec(line)?.[0].toLowerCase();
  // Noun uses such as "Seal material is rubber" are common in catalogues.
  if (!word || !imperative.has(word) || isConstraint(line) ||
    /^(?:\S+\s+){1,5}(?:is|are|was|were|has|have|consists|contains|means)\b/iu.test(line.split(/[,;]/u, 1)[0]) ||
    /^\S+\s+(?:of|for)\b/iu.test(line)) return undefined;
  if (!/\s+\S/u.test(line)) return undefined;
  return { title: line.replace(/[.;]$/u, "").trim(), condition: guard ? guard[1] + " " + guard[2].trim() : "" };
}
export const proceduralLabel = (text) => !!actionPhrase(text) || processNouns.test(text);
export const referencePattern = new RegExp("\\b" + marker + "\\s*#?\\s*([0-9]+(?:\\.[0-9]+)*)", "giu");
export function references(value) {
  return Array.from(value.matchAll(referencePattern), (match) => match[1]);
}
/** A numeric list can use "Step 1 and 2". A mixed AND/OR expression needs grouping. */
export function prerequisiteList(value) {
  const numbers = value.replace(new RegExp(marker + "\\s*", "giu"), "").replace(/,\s*(?=(?:or|and)\b)/giu, " ").replace(/[.]$/u, "").trim();
  if (!/^#?\d+(?:\.\d+)*(?:\s*(?:,|;|&|\band\b|\bor\b|\/)\s*#?\d+(?:\.\d+)*)*$/iu.test(numbers)) return undefined;
  const any = /\bor\b|\//iu.test(numbers), all = /\band\b|&/iu.test(numbers);
  return { ids: [...numbers.matchAll(/\d+(?:\.\d+)*/gu)].map((m) => m[0]), any, ambiguous: any && all };
}
export function stageRef(text) {
  const value = text.trim().replace(/[.;]$/u, "").trim();
  const number = /^(?:step|stage|phase|task|checkpoint|schritt|étape|paso)?\s*#?\s*(\d+(?:\.\d+)*)$/iu.exec(value);
  return number ? { ordinal: number[1] } : { label: value };
}
export function forbiddenDestination(line) {
  const match = /\b(?:do not|don['’]t|must not|shall not|never)\s+(?:go (?:back )?to|proceed to|continue (?:to|with)|return to|jump to|skip to|repeat)\s+((?:step|stage|phase|task|checkpoint)\s*#?\s*\d+(?:\.\d+)*)\b/iu.exec(line);
  return match && stageRef(match[1]);
}
/** Directed jumps must name an actual destination. "Check the latch in Step 2" is context. */
export function transition(line) {
  const jump = /\b(?:go (?:back )?to|return to|proceed to|continue (?:with|to)|skip to|repeat|jump to)\s+((?:step|stage|phase|task|checkpoint)\s*#?\s*\d+(?:\.\d+)*)\b/iu.exec(line);
  if (!jump) return undefined;
  if (/\b(?:not|never|don['’]t)\b/iu.test(line.slice(0, jump.index).split(/[,;]/u).at(-1))) return undefined;
  const prefix = line.slice(0, jump.index).trim().replace(/[,;:]?\s*(?:then)?\s*$/iu, "").trim();
  const suffix = line.slice(jump.index + jump[0].length).trim().replace(/[.;]$/u, "");
  const condition = /^(?:if|unless|when|once|otherwise|else)\b/iu.test(prefix) ? prefix :
    /^(?:if|unless|when|once)\b/iu.test(suffix) ? suffix : "";
  return { to: stageRef(jump[1]), condition, repeat: /^(?:go back|return|repeat)/iu.test(jump[0]) };
}
