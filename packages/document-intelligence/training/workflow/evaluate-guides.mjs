/** Local reproducibility check for existing Cueveris guides and independent PET families. */
import { readFile } from "node:fs/promises";
import { cpus } from "node:os";
import { createHash } from "node:crypto";
import { buildProcessGraph } from "../../src/workflow/index.js";
import { actionPhrase } from "../../src/workflow/language.js";

const reference = {
  "Bankart.txt":13, "Bankart_simple.txt":13, "Cholecystectomy.txt":6, "Coffee_Brewing.txt":4,
  "Leica_M10_Assembly.txt":6, "Real_01_House_Construction.txt":6, "Real_02_Manufacturing.txt":6,
  "Real_03_Surgery.txt":7, "Real_04_Dancing.txt":8, "Real_05_Sport.txt":5,
  "bankart_completion_criteria_only.txt":13, "bankart_simplified_completion_criteria.txt":13,
  "dataParametersLogicStructured.txt":6,
};
const docs = await Promise.all(Object.keys(reference).map(async (name) => ({
  id:name, name, blocks:[{text:await readFile(new URL("../../../../guidance-library/" + name, import.meta.url),"utf8")}],
})));
let literalTitlesMatched = 0, declared = 0, recovered = 0, exactOrder = 0;
for (const document of docs) {
  const labels = [...document.blocks[0].text.matchAll(/^\s*(?:STEP|STAGE|PHASE|TASK)\s*\d+\s*[:.)–—-]\s*(.+)$/gim)].map((m) => m[1].trim());
  if (labels.length !== reference[document.name]) throw new Error("Fixture heading count changed in " + document.name);
  const stages = buildProcessGraph([document]).stages;
  declared += labels.length; recovered += stages.length;
  const matched = labels.filter((label, i) => stages[i]?.title === label).length;
  literalTitlesMatched += matched;
  if (matched === labels.length && matched === stages.length) exactOrder++;
}
const timings = [];
for (let repeat = 0; repeat < 20; repeat++) for (const document of docs) {
  const start = performance.now();
  buildProcessGraph([document]); timings.push(performance.now() - start);
}
timings.sort((a,b)=>a-b);
const report = {
  hardware:cpus()[0]?.model, node:process.version,
  structuredGuides:{ documents:docs.length, byteDistinct:new Set(docs.map((d) => createHash("sha256").update(d.blocks[0].text).digest("hex"))).size,
    stagesDeclared:declared, stagesReturned:recovered, literalTitlesInPosition:literalTitlesMatched, documentsInExactOrder:exactOrder },
  warmGraphOnlyMs:{samples:timings.length, p50:+timings[Math.floor(timings.length*.50)].toFixed(2),p95:+timings[Math.floor(timings.length*.95)].toFixed(2)},
};
if (process.argv[2]) {
  const raw = await readFile(process.argv[2]);
  const training = JSON.parse(await readFile(new URL("pet-evaluation.json",import.meta.url),"utf8"));
  if (createHash("sha256").update(raw).digest("hex") !== training.sourceSHA256) throw new Error("Evaluation requires the training record's source file.");
  const rows = raw.toString("utf8").trim().split(/\r?\n/u).map((line) => JSON.parse(line))
    .filter((r) => training.splits.test.includes(r["document name"].split(".")[0]));
  const score = (predictions, labels) => {
    const tp = predictions.filter((p,i) => p && labels[i]).length;
    const fp = predictions.filter((p,i) => p && !labels[i]).length;
    const fn = predictions.filter((p,i) => !p && labels[i]).length;
    const tn = predictions.length-tp-fp-fn;
    return {tp,fp,fn,tn};
  };
  const labels = [], rule = [], hybrid = [];
  for (const row of rows) {
    const text = row.tokens.join(" ").replace(/\s+([,.;!?])/gu,"$1");
    labels.push(row["ner-tags"].includes("B-Activity"));
    rule.push(!!actionPhrase(text));
    hybrid.push(buildProcessGraph([{id:"held-out",name:"sentence.txt",blocks:[{text}]}]).stages.length>0);
  }
  report.heldOutSentencePresence = { sentences:rows.length, predicate:"any annotated B-Activity", imperativeRule:score(rule,labels), graphWithTagger:score(hybrid,labels) };
}
console.log(JSON.stringify(report,null,2));
