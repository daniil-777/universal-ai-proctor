import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildProcessGraph, assessStageReadiness } from "../../src/workflow/index.js";

const source = (text, id = "sop", name = id + ".txt") => ({ id, name, blocks: [{ id: "block", page: 1, text }] });
const titles = (g) => g.stages.map((s) => s.title);
const links = (g) => g.edges.map((e) => [e.from, e.to, e.kind, e.condition]);
const states = (g, done = [], opts) => assessStageReadiness(g, done, opts).map((s) => s.status);
const example = async (name) => source(await readFile(new URL("../../examples/workflow/" + name, import.meta.url), "utf8"), name, name);

test("existing Cueveris coffee and Leica guides retain rich explicit fields", async () => {
  for (const [name, count] of [["Coffee_Brewing.txt", 4], ["Leica_M10_Assembly.txt", 6]]) {
    const text = await readFile(new URL("./fixtures/" + name, import.meta.url), "utf8");
    const g = buildProcessGraph([source(text, name)]);
    assert.equal(g.stages.length, count);
    assert.equal(g.edges.length, count - 1);
    assert.ok(g.rows.every((r) => r.actions && r.criteria));
    assert.ok(g.principles.length >= 2);
    assert.ok(g.principleEvidence.every((p) => p.citations.length));
    assert.deepEqual(Object.keys(g.rows[0]).sort(), ["actions", "criteria", "duration", "instruments", "objective", "step"]);
    if (name.startsWith("Coffee")) {
      assert.equal(g.rows[0].objective, "Set up the brewer.");
      assert.match(g.rows[0].actions, /discard the rinse water/);
      assert.equal(g.rows[0].criteria, "The filter is fitted and rinsed.");
    }
  }
});
test("quoted multi-line CSV, escapes and UTF-16 source locations survive extraction", () => {
  const f = source('Stage,Actions,Criteria,Duration\r\n"Inspect 📦","Read the slip,\r\nthen mark ""OK"".","Code legible",20 s', "a", "reader.csv");
  const g = buildProcessGraph([f]);
  assert.equal(g.rows[0].actions, 'Read the slip,\nthen mark "OK".');
  assert.equal(g.rows[0].duration, "20 s");
  assert.deepEqual(g.stages[0].evidence.criteria.map((c) => c.line), [2, 3]);
  for (const c of g.stages[0].citations) assert.equal(f.blocks[0].text.slice(c.start, c.end), c.quote);
  const bad = buildProcessGraph([source('Stage,Criteria\n"Inspect seal,absent', "bad", "guide.csv")]);
  assert.equal(bad.rows.length, 0);
  assert.ok(bad.issues.some((i) => i.code === "malformed-table"));
});
test("office rows, markdown tables and multilingual explicit headings stay grounded", () => {
  const s = {id:"d", name:"guide.docx", blocks:[
    {page:2, kind:"table", text:"Step\tAction\tCriteria", cells:["Step","Action","Criteria"]},
    {page:2, kind:"table", text:"1\tAlign the pins\tPins sit\nflush.", cells:["1","Align the pins","Pins sit\nflush."]},
  ]};
  const g = buildProcessGraph([s,source("| Step | Tools |\n| --- | --- |\n| Align the pins | Guide plate |", "sheet")]);
  assert.equal(g.stages.length, 1);
  assert.equal(g.rows[0].criteria, "Pins sit\nflush.");
  assert.equal(g.rows[0].instruments, "Guide plate");
  assert.deepEqual(g.stages[0].evidence.criteria.map((c) => [c.page,c.line]), [[2,1],[2,2]]);
  assert.equal(buildProcessGraph([source("Étape 1 — Monter le cadre\nObjectif: Aligner les pièces.")]).rows[0].objective, "Aligner les pièces.");
});
test("unstructured prose, guards and explicit next connectives yield reviewed actions", () => {
  const f = source("First inspect the seal. Then pack the carton. The carton is recyclable.\nIf the label is torn, print a replacement.\nNever cover the code.");
  const g = buildProcessGraph([f]);
  assert.deepEqual(titles(g), ["inspect the seal", "pack the carton", "print a replacement"]);
  assert.deepEqual(links(g), [["stage-1", "stage-2", "sequence", undefined]]);
  assert.deepEqual(g.stages[2].conditions, ["If the label is torn"]);
  assert.ok(g.stages.every((s) => s.review));
  assert.deepEqual(g.principles, ["Never cover the code."]);
  for (const stage of g.stages) for (const cite of stage.citations)
    assert.equal(f.blocks[0].text.slice(cite.start, cite.end), cite.quote);
});
test("review uncertainty for low-quality OCR, separate numbering line and a manual correction", () => {
  const s = {id:"p", name:"photo.png", blocks:[
    {id:"a", text:"Step 1", page:1, method:"ocr", confidence:.42, bbox:[.1,.1,.8,.2]},
    {id:"b", text:"Inspect the carton", page:1, method:"ocr", confidence:.95},
    {id:"c", text:"Step 2 — Seal the carton", page:2, method:"operator"},
  ]};
  const g = buildProcessGraph([s]);
  assert.deepEqual(titles(g), ["Inspect the carton","Seal the carton"]);
  assert.equal(g.stages[0].review, true); assert.equal(g.stages[1].review, false);
  assert.deepEqual(g.stages[0].evidence.step.map((c) => c.blockId), ["a","b"]);
  assert.deepEqual(g.stages[0].citations[0].bbox, [.1,.1,.8,.2]);
});
test("printed number alone, glossary, captions and disconnected OCR remain non-actions", () => {
  const docs = [
    source("1. Red kraft paper\n2. Blue board\nVersion 3.2\nSeal material is rubber.\nThe operator stored the paperwork."),
    {id:"f", name:"diagram.pdf", blocks:[{page:1, kind:"caption", text:"Figure 2. Inspect the carton."},{page:1,kind:"diagram",text:"Carton\nLabel\nBench"}]},
  ];
  const g = buildProcessGraph(docs);
  assert.equal(g.rows.length, 0); assert.equal(g.edges.length, 0);
  assert.equal(g.issues.filter((i) => i.code === "no-stages").length, 2);
});
test("numeric jumps are document-local and branch targets never acquire a path through a sibling", () => {
  const a = source("Step 1 — Inspect the part\nActions: If chipped, go to step 3; otherwise go to step 2.\nStep 2 — Pack the part\nStep 3 — Reject the part");
  const g = buildProcessGraph([a, source("Step 1 — Turn the dial\nNext: Step 4", "other")]);
  assert.deepEqual(links(g), [
    ["stage-1","stage-3","conditional","If chipped"], ["stage-1","stage-2","conditional","otherwise"],
  ]);
  assert.ok(g.issues.some((i) => i.code === "unresolved-reference" && i.citations[0].sourceId === "other"));
});
test("exact shared stage merges corroborating evidence and conflicting fields retain both versions", async () => {
  const sources = await Promise.all(["packing-guide.md","reader-card.tsv","legacy-reader-card.tsv"].map(example));
  const g = buildProcessGraph(sources);
  assert.equal(g.stages.length, 4);
  const scan = g.stages[1];
  assert.equal(scan.row.instruments, "Handheld reader");
  assert.equal(scan.row.duration, ""); assert.equal(scan.row.criteria, "");
  assert.deepEqual(scan.alternatives.duration.map((v) => v.value), ["15 seconds","60 seconds"]);
  assert.ok(scan.alternatives.criteria.every((v) => v.citations.length));
  assert.ok(g.issues.some((i) => i.code === "cycle"));
  assert.equal(g.issues.filter((i) => i.code === "field-disagreement").length, 2);
  assert.equal(g.stages[3].prerequisites[0], "Step 2");
  assert.deepEqual(new Set(scan.citations.map((c) => c.sourceName)), new Set(sources.map((s)=>s.name)));
});
test("repeated stages within one procedure keep their identities and their original order", () => {
  const g = buildProcessGraph([source("Step 1 — Inspect the latch\nStep 2 — Close the hatch\nStep 3 — Inspect the latch"),source("Step 1 — Inspect the latch","card")]);
  assert.equal(g.stages.length, 4);
  assert.equal(g.edges.length, 2);
  assert.equal(g.edges[1].to,"stage-3");
});
test("source-specific guards prevent unsafe merging and negative constraints are never proposed as jumps", () => {
  const first = source("Step 1 — Close the hatch\nCondition: If the bracket is present\nDo not go to step 2.\nStep 2 — Seal the carton");
  const second = source("Step 1 — Close the hatch\nCondition: If the bracket is absent\nPrinciples:\nNever seal the carton.","card");
  const g = buildProcessGraph([first,second]);
  assert.equal(g.stages.length, 3); assert.equal(g.edges.length, 0);
  assert.ok(g.issues.find((i) => i.code === "different-guards"));
  assert.ok(g.issues.find((i) => i.code === "prohibited-action"));
  const negative = buildProcessGraph([source("Step 1 — Inspect the latch\nActions: If damaged, do not proceed to Step 3.\nStep 3 — Pack the latch")]);
  assert.equal(negative.edges.length, 0);
});
test("opposing orders form a reported reviewable cycle across files", () => {
  const g = buildProcessGraph([source("Step 1 — Scan the label\nStep 2 — Close the lid"),source("Step 1 — Close the lid\nStep 2 — Scan the label","b")]);
  assert.equal(g.stages.length, 2); assert.ok(g.edges.every((e) => e.review));
  assert.ok(g.issues.find((i) => i.code === "order-disagreement"));
});
test("diagram topology is explicit, scoped, reviewable for OCR, and tied to later named stages", () => {
  const g = buildProcessGraph([{id:"s", name:"diagram.pdf",blocks:[
    {id:"fig",page:1,kind:"diagram",text:"A[Inspect the carton] -->|passed| B[Pack the carton]",method:"ocr",confidence:.93},
    {id:"text",page:2,kind:"text",text:"Step 1 — Inspect the carton\nStep 2 — Pack the carton"},
  ]}]);
  assert.deepEqual(titles(g),["Inspect the carton","Pack the carton"]);
  assert.equal(g.edges.length, 1); assert.equal(g.edges[0].condition, "passed"); assert.equal(g.edges[0].review,true);
  assert.equal(g.edges[0].citations[0].blockId, "fig");
  const empty = buildProcessGraph([{id:"f",name:"keys.png",blocks:[{text:"Panel A → Panel B",kind:"diagram"}]}]);
  assert.equal(empty.stages.length, 0); assert.equal(empty.edges.length, 0);
});
test("empty collections and output limits are explicit", () => {
  assert.deepEqual(buildProcessGraph([]).stages,[]);
  assert.throws(() => buildProcessGraph([source("a","x"),source("b","x")]),/unique id/);
  const g = buildProcessGraph([source(Array.from({length:115},(_,i) => "Step " + (i+1) + " — Inspect panel " + (i+1)).join("\n"))]);
  assert.equal(g.stages.length,100);
  assert.ok(g.issues.some((i) => i.code === "stage-limit"));
});
test("unnumbered operator entries retain stage identity without inventing order", () => {
  const g = buildProcessGraph([{ id: "manual", name: "annotations", blocks: [
    { text: "Stage: Align the crosshair", method: "operator", page: 1 },
    { text: "Stage: Save the reading", method: "operator", page: 2 },
  ] }]);
  assert.deepEqual(titles(g), ["Align the crosshair", "Save the reading"]);
  assert.deepEqual(g.edges, []);
  assert.ok(g.stages.every((s) => !s.review && s.citations[0].method === "operator"));
});
test("manual entries can be added to an existing unstructured document", () => {
  const g = buildProcessGraph([{ id: "mixed", name: "field-notes", blocks: [
    {text:"Inspect the carton.", method:"native"},
    {text:"Stage: Align the crosshair", method:"operator"},
    {text:"Weigh the package.", method:"native"},
  ] }]);
  assert.deepEqual(titles(g), ["Inspect the carton","Align the crosshair","Weigh the package"]);
  assert.deepEqual(g.edges, []);
});
test("the local supervised tagger proposes grounded declarative activities and never creates flow", () => {
  const text = "The clerk checks the application. The invoice is sent to the reviewer. The carton is recyclable.";
  const g = buildProcessGraph([source(text)]);
  assert.deepEqual(titles(g), ["The clerk checks the application", "The invoice is sent to the reviewer"]);
  assert.ok(g.stages.every((s) => s.methods.includes("activity-tagger") && s.review && text.includes(s.citations[0].quote)));
  assert.deepEqual(g.edges, []);
  assert.ok(states(g).every((s) => s === "review"));
});
test("hard prerequisites, state preconditions and conditional paths use scoped human decisions", () => {
  const g = buildProcessGraph([source("Step 1 — Inspect the part\nActions: If chipped, go to step 3; otherwise go to step 2.\nStep 2 — Pack the part\nStep 3 — Reject the part\nPrerequisites: Step 1\nStep 4 — Log the transfer\nPrerequisites: The ledger is open")]);
  assert.deepEqual(states(g),["ready","waiting","waiting","decision"]);
  const after = assessStageReadiness(g,["stage-1"]);
  assert.equal(after[0].status,"complete"); assert.equal(after[1].status,"decision");
  const positive = after[2].checks.find((c) => c.label === "If chipped").id;
  const fallback = after[1].checks[0].id;
  const ledger = after[3].checks[0].id;
  assert.deepEqual(states(g,["stage-1"],{acceptedConditions:[positive,ledger]}),["complete","decision","ready","ready"]);
  assert.deepEqual(states(g,["stage-1"],{acceptedConditions:[positive,fallback]}).slice(1,3),["review","review"]);
});
test("operator acknowledgments release reviewed prose and preserve mandatory graph prerequisites", () => {
  const g = buildProcessGraph([source("Step 1 — Check the seal\nStep 2 — Prepare the carton\nPrerequisites: Step 1\nCondition: If the label is dry")]);
  assert.deepEqual(states(g),["ready","waiting"]);
  const when = assessStageReadiness(g,["stage-1"])[1];
  assert.equal(when.status,"decision"); assert.equal(when.checks.length,1);
  assert.equal(states(g,["stage-1"],{acceptedConditions:[when.checks[0].id]})[1],"ready");
  const loose = buildProcessGraph([source("Prepare the carton.")]);
  assert.equal(states(loose)[0],"review");
  assert.equal(states(loose,[],{reviewedStageIds:["stage-1"]})[0],"ready");
});
test("explicitly connecting a decision produces cited guards and never an executable question", () => {
  const g = buildProcessGraph([{id:"f",name:"lens-check.bpmn",blocks:[
    {id:"in",kind:"diagram",text:"Inspect the surface → Scratch visible?"},
    {id:"yes",kind:"diagram",text:"Scratch visible? → |Yes| Replace the lens"},
    {id:"no",kind:"diagram",text:"Scratch visible? → |No| Pack the lens"},
  ]}]);
  assert.deepEqual(titles(g),["Inspect the surface","Replace the lens","Pack the lens"]);
  assert.deepEqual(links(g),[
    ["stage-1","stage-2","conditional","Scratch visible? — Yes"],
    ["stage-1","stage-3","conditional","Scratch visible? — No"],
  ]);
  assert.deepEqual(g.edges[0].citations.map((c) => c.blockId),["in","yes"]);
  const conflicting = assessStageReadiness(g, ["stage-1"]).flatMap((state) => state.checks.map((c) => c.id));
  assert.deepEqual(states(g, ["stage-1"], { acceptedConditions: conflicting }).slice(1), ["review", "review"]);
  const root = buildProcessGraph([{id:"r",name:"decision.drawio",blocks:[{kind:"diagram",text:"Is the label legible? → |Yes| Record the shipment"}]}]);
  assert.deepEqual(root.stages[0].conditions,["Is the label legible? — Yes"]); assert.equal(states(root)[0],"decision");
});
test("listed AND and OR prerequisites remain different gates for confirmation", () => {
  const g = buildProcessGraph([source("Step 1 — Scan the code\nStep 2 — Enter the code\nStep 3 — Open the ledger\nRequires: Step 1 or 2\nStep 4 — Close the ledger\nRequires: Step 1 and 2")]);
  const required = g.edges.filter((e)=>e.kind==="prerequisite");
  assert.equal(required.length,4);
  assert.ok(required.filter((e)=>e.to==="stage-3").every((e)=>e.anyOf));
  assert.ok(required.filter((e)=>e.to==="stage-4").every((e)=>!e.anyOf));
  assert.deepEqual(states(g,["stage-1"]).slice(2),["ready","waiting"]);
  assert.deepEqual(states(g,["stage-2"]).slice(2),["ready","waiting"]);
  assert.deepEqual(states(g,["stage-1","stage-2"]).slice(2),["ready","ready"]);
});
test("a declared return route never prevents entering the reviewed first stage", async () => {
  const g = buildProcessGraph([await example("packing-guide.md")]);
  assert.ok(g.edges.some((e)=>e.repeat && e.to==="stage-1"));
  assert.equal(assessStageReadiness(g,[],{reviewedStageIds:["stage-1"]})[0].status,"ready");
});
test("a corroborating workcard retains the original hard prerequisite in either upload order", () => {
  const main = source("Step 1 — Inspect housing\nStep 2 — Attach green label\nActions: Apply green label.\nCriteria: Label is attached.\nRequires: Step 1");
  const card = source("Stage,Actions,Criteria,Tools,Objective\nAttach green label,Apply green label.,Label is attached.,Roller,Identify the checked housing.", "card", "packing-record.csv");
  for (const files of [[main,card],[card,main]]) {
    const g=buildProcessGraph(files);
    assert.equal(g.stages.length,2);
    const stage=g.stages.find((s)=>s.title==="Attach green label"), upstream=g.stages.find((s)=>s.title==="Inspect housing");
    assert.deepEqual(stage.prerequisites,["Step 1"]);
    assert.equal(stage.row.instruments,"Roller");
    assert.deepEqual(g.edges.filter((e)=>e.kind==="prerequisite").map((e)=>[e.from,e.to]),[[upstream.id,stage.id]]);
    assert.equal(assessStageReadiness(g,[]).find((r)=>r.stageId===stage.id).status,"waiting");
    assert.equal(assessStageReadiness(g,[upstream.id]).find((r)=>r.stageId===stage.id).status,"ready");
  }
});
test("a neutral workcard never bridges differently qualified variants", () => {
  const common="Stage: Attach green label\nActions: Apply green label.\nCriteria: Label is attached.";
  const a=source(common+"\nCondition: If the package is small","small"), b=source(common+"\nCondition: If the package is large","large"), card=source(common+"\nTools: Roller","card");
  for (const order of [[a,b,card],[card,b,a],[a,card,b]]) {
    const g=buildProcessGraph(order);
    assert.equal(g.stages.length,2);
    assert.ok(g.stages.every((s)=>s.review && s.conditions.length===1 && !s.row.instruments));
    const notice=g.issues.find((i)=>i.code==="ambiguous-supplement");
    assert.deepEqual(new Set(notice.stageIds),new Set(g.stages.map((s)=>s.id)));
    assert.ok(notice.citations.some((c)=>c.sourceId==="card"));
  }
});
test("a native task from an authored process notation keeps its title without a learned verb", () => {
  const g = buildProcessGraph([{id:"n",name:"schritte.bpmn",blocks:[
    {kind:"diagram",role:"activity",text:"Rechnungsprüfung"},
    {kind:"diagram",role:"activity",text:"Freigabe"},
    {kind:"diagram",role:"activity",text:"Dokumentenablage"},
    {kind:"diagram",text:"Rechnungsprüfung → Freigabe"},
  ]}]);
  assert.deepEqual(titles(g),["Rechnungsprüfung","Freigabe","Dokumentenablage"]);
  assert.deepEqual(links(g),[["stage-1","stage-2","sequence",undefined]]);
});
test("an explicitly prohibited jump suppresses a conflicting numbered default", () => {
  const g=buildProcessGraph([source("Step 1 — Inspect the label\nIf the code is missing, do not proceed to Step 2.\nStep 2 — Seal the carton")]);
  assert.deepEqual(g.edges,[]);
  assert.ok(g.principles.includes("If the code is missing, do not proceed to Step 2."));
  assert.ok(g.issues.some((i)=>i.code==="restricted-route" && i.stageIds.includes("stage-2")));
  assert.ok(g.stages.every((s)=>s.review));
});

test("physical page fractions and bibliography stay out of documented prerequisites", () => {
  const blocks = [
    {id:"stages",page:1,text:"Step 1 — Inspect label\nStep 2 — Verify contents\nStep 3 — Close case\nRequires: Step 2"},
    {id:"folio",page:1,text:"1 / 2",bbox:[.89,.94,.96,.97]},
    {id:"references",page:2,text:"References\nExample bibliography citation"},
  ];
  const make = (blocks) => buildProcessGraph([{id:"brief", name:"brief.pdf", pages:2, blocks}]);
  const graph = make(blocks);
  assert.deepEqual(graph.stages[2].prerequisites,["Step 2"]);
  assert.deepEqual(graph.edges.filter(e => e.kind === "prerequisite").map(e => [e.from,e.to]),[["stage-2","stage-3"]]);
  const interior = make([blocks[0], {...blocks[1],bbox:[.2,.4,.4,.42]}]);
  assert.ok(interior.stages[2].prerequisites.some(value => value.includes("1 / 2")));
  const continued = make([
    {id:"instruction",page:1,text:"Step 1 — Inspect housing\nActions: Check the upper surface"},
    blocks[1],
    {id:"continued",page:2,text:"and the underside for cracks."},
  ]);
  assert.match(continued.stages[0].row.actions,/and the underside for cracks/);
});
