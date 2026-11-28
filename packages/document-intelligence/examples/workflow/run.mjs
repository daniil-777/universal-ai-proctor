import { readFile } from "node:fs/promises";
import { buildProcessGraph, assessStageReadiness } from "../../src/workflow/index.js";

const names = ["packing-guide.md", "reader-card.tsv"];
if (process.argv.includes("--conflict")) names.push("legacy-reader-card.tsv");
const sources = await Promise.all(names.map(async (name) => ({
  id: name, name, blocks: [{ page: 1, text: await readFile(new URL(name, import.meta.url), "utf8") }],
})));
const graph = buildProcessGraph(sources);
console.table(graph.stages.map((s) => ({
  stage: s.title, sources: [...new Set(s.citations.map((c) => c.sourceName))].join(", "),
  duration: s.row.duration, review: s.review,
})));
for (const edge of graph.edges) {
  console.log(edge.from, "→", edge.to, edge.kind, edge.condition || "");
}
for (const issue of graph.issues) {
  console.log(issue.code, issue.message, issue.citations.map((c) => c.sourceName + " line " + c.line));
}
console.table(assessStageReadiness(graph, []).map((s) => ({ stage: s.stageId, status: s.status })));
