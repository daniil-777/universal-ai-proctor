import test from 'node:test';
import assert from 'node:assert/strict';
import { strToU8, strFromU8, unzipSync, zipSync } from 'fflate';
import { extractDocument, createDocumentReader, previewDocumentPage } from '../../src/formats/index.ts';
import { nativeLines } from '../../src/formats/layout.ts';
import {
  bpmnFixture,
  drawioFixture,
  odtFixture,
  slideFixture,
  wordFixture,
  workbookFixture,
} from './fixtures.mjs';

const extract = (bytes, name) => extractDocument(new File([bytes], name));
test('Word paragraphs and table cells retain distinct evidence', async () => {
  const doc = await extract(wordFixture(), 'card.docx');
  assert.equal(doc.blocks[0].kind, 'heading');
  assert.deepEqual(
    doc.blocks.filter((b) => b.kind === 'table').map((b) => b.cells),
    [
      ['Stage', 'Action', 'Check'],
      ['Mount', 'Attach the lens', 'Lock mark visible'],
      ['Inspect', 'Inspect the surface', 'Record each scratch'],
    ],
  );
  assert.equal(doc.blocks.length, 4);
});
test('slide references follow the presentation order and explicit arrow direction', async () => {
  const doc = await extract(slideFixture(), 'arrows.pptx');
  assert.equal(doc.pages, 2);
  assert.ok(
    doc.blocks.find(
      (b) => b.page === 1 && b.kind === 'diagram' && b.text === 'Mount the lens → Inspect the surface',
    ),
  );
  assert.ok(doc.blocks.find((b) => b.page === 2 && b.text === 'Save the record'));
});
test('workbook preserves blank cells and cached values without executing formulas', async () => {
  const doc = await extract(workbookFixture(), 'workbook.xlsx');
  assert.deepEqual(
    doc.blocks.map((b) => b.cells),
    [
      ['Stage', '', 'Check'],
      ['Inspect lens', '', '4'],
    ],
  );
});
test('OpenDocument native headings and nested lists', async () => {
  assert.deepEqual(
    (await extract(odtFixture(), 'card.odt')).blocks.map((b) => [b.kind, b.text]),
    [
      ['heading', 'Inspection'],
      ['list', 'Mount the lens'],
    ],
  );
});
test('worksheet recognition preserves display units, percentages, and the 1904 date epoch', async () => {
  const parts = unzipSync(workbookFixture());
  parts['xl/workbook.xml'] = strToU8(
    strFromU8(parts['xl/workbook.xml']).replace('<sheets>', '<workbookPr date1904="1"/><sheets>'),
  );
  parts['xl/styles.xml'] = strToU8(
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts><numFmt numFmtId="164" formatCode="0.0 &quot;mm&quot;"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="10"/><xf numFmtId="164"/><xf numFmtId="14"/></cellXfs></styleSheet>',
  );
  parts['xl/worksheets/sheet8.xml'] = strToU8(
    strFromU8(parts['xl/worksheets/sheet8.xml']).replace(
      '</sheetData>',
      '<row r="3"><c r="A3" s="1"><v>0.75</v></c><c r="B3" s="2"><v>2.6</v></c><c r="C3" s="3"><v>1</v></c></row></sheetData>',
    ),
  );
  assert.deepEqual((await extract(zipSync(parts), 'units.xlsx')).blocks.at(-1).cells, [
    '75.00%',
    '2.6 mm',
    '1904-01-02',
  ]);
});
test('CSV quoted multiline, quoted comma, escaped quotation mark and semicolon export', async () => {
  const doc = await extract('Stage,Action\r\nInspect,"Clean, then\nverify ""alignment"""', 'quoted.csv');
  assert.deepEqual(doc.blocks[1].cells, ['Inspect', 'Clean, then\nverify "alignment"']);
  assert.deepEqual((await extract('Stage;Action\nInspect;Check', 'local.csv')).blocks[1].cells, [
    'Inspect',
    'Check',
  ]);
  await assert.rejects(extract('step,"unfinished', 'bad.csv'), /quoted table cell/);
});
test('explicit BPMN branches and compressed draw.io connectors preserve their labels', async () => {
  const bpmn = await extract(bpmnFixture, 'quality.bpmn');
  assert.ok(bpmn.blocks.some((b) => b.role === 'activity' && b.text === 'Inspect the surface'));
  assert.ok(bpmn.blocks.some((b) => b.text === 'Scratch visible? → |Yes| Replace the lens'));
  assert.ok(bpmn.blocks.some((b) => b.text === 'Scratch visible? → |No| Pack the lens'));
  const draw = await extract(drawioFixture(), 'flow.drawio');
  assert.ok(draw.blocks.some((b) => b.text === 'Mount lens → Inspect surface'));
});
test('HTML tables and SVG text have no dependency on a browser or external images', async () => {
  const doc = await extract(
    '<html><body><h1>Inspection</h1><table><tr><td>Stage</td><td>Check</td></tr></table><img src="https://example.invalid/ignored.jpg"/></body></html>',
    'guide.html',
  );
  assert.deepEqual(
    doc.blocks.map((b) => b.kind),
    ['heading', 'table'],
  );
  const svg = await extract(
    '<svg xmlns="http://www.w3.org/2000/svg"><title>Fixture</title><text>Inspect lens</text><path d="M 1,2 L 10,20"/></svg>',
    'flow.svg',
  );
  assert.ok(svg.blocks.some((b) => b.text === 'Inspect lens'));
  assert.ok(svg.warnings.some((s) => s.includes('connector')));
});
test('text types preserve BOM, page, non-ASCII labels, and refuse binary files', async () => {
  const bytes = Buffer.concat([
    Buffer.from([0xff, 0xfe]),
    Buffer.from('Étalonnage\f2. Überprüfen', 'utf16le'),
  ]);
  const doc = await extract(bytes, 'manual.txt');
  assert.equal(doc.pages, 2);
  assert.equal(doc.blocks[1].page, 2);
  assert.match(doc.blocks[1].text, /Überprüfen/);
  await assert.rejects(extract(Uint8Array.of(1, 2, 0, 3), 'raw.txt'), /binary data/);
  await assert.rejects(extract('abc', 'unknown.abc'), /Unsupported/);
});
test('HTML ordered lists preserve author numbering, nesting, and explicit counter resets', async () => {
  const body =
    '<html><body><ol start="3"><li>Inspect the lens<ol><li>Check the seal</li></ol></li><li value="7">Pack the lens</li></ol></body></html>';
  assert.deepEqual(
    (await extract(body, 'list.html')).blocks.map((b) => b.text),
    ['3. Inspect the lens', '3.1. Check the seal', '7. Pack the lens'],
  );
});
test('invalid archives, expanded size, declared XML entities and cancellation produce clear errors', async () => {
  await assert.rejects(
    extract(zipSync({ 'word/document.xml': strToU8('<!DOCTYPE a><a/>') }), 'raw.docx'),
    /declarations/,
  );
  await assert.rejects(
    extract(zipSync({ 'word/document.xml': new Uint8Array(5 * 1024 * 1024 + 1) }), 'large.docx'),
    /expanded document limit/,
  );
  await assert.rejects(extractDocument(new File(['ok'], 'ok.txt'), { signal: AbortSignal.abort() }), {
    name: 'AbortError',
  });
  const reader = createDocumentReader();
  reader.dispose();
  await assert.rejects(reader.read(new File(['ok'], 'ok.txt')), /closed/);
  assert.equal(await previewDocumentPage(new File(['sample'], 'ok.txt'), 1), null);
});
test('native PDF positions reconcile a two-column reading order and tabular headers', () => {
  const view = { width: 600, height: 800, convertToViewportPoint: (x, y) => [x, 800 - y] };
  const item = (str, x, y) => ({
    str,
    transform: [12, 0, 0, 12, x, y],
    width: str.length * 6,
    height: 12,
    dir: 'ltr',
    hasEOL: true,
  });
  const lines = nativeLines(
    [
      item('Left one', 35, 750),
      item('Right one', 325, 750),
      item('Left two', 35, 700),
      item('Right two', 325, 700),
    ],
    view,
    1,
  );
  assert.deepEqual(
    lines.map((l) => l.text),
    ['Left one', 'Left two', 'Right one', 'Right two'],
  );
  const table = nativeLines(
    [item('Stage', 35, 750), item('Check', 325, 750), item('Inspect', 35, 720), item('No cracks', 325, 720)],
    view,
    1,
  );
  assert.deepEqual(
    table.map((l) => l.cells),
    [
      ['Stage', 'Check'],
      ['Inspect', 'No cracks'],
    ],
  );
});
test('closing a reader also cancels an in-flight file read', async () => {
  const reader = createDocumentReader(),
    file = new File(['Mount the lens'], 'slow.txt');
  let release;
  file.arrayBuffer = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  const reading = reader.read(file);
  reader.dispose();
  release(new TextEncoder().encode('Mount the lens').buffer);
  await assert.rejects(reading, { name: 'AbortError' });
});
test('machine process conditions retain expression text and the authored otherwise path', async () => {
  const xml =
    '<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL"><globalTask id="unused" name="Unused template"/><process id="p"><exclusiveGateway id="gate" name="In tolerance?" default="fallback"/><task id="pass" name="Pack the unit"/><task id="hold" name="Hold the unit"/><sequenceFlow id="valid" sourceRef="gate" targetRef="pass"><conditionExpression>width &lt; 8</conditionExpression></sequenceFlow><sequenceFlow id="fallback" sourceRef="gate" targetRef="hold"/></process></definitions>';
  const doc = await extract(xml, 'conditional.bpmn');
  assert.ok(doc.blocks.some((b) => b.text === 'In tolerance? → |width < 8| Pack the unit'));
  assert.ok(doc.blocks.some((b) => b.text === 'In tolerance? → |Otherwise| Hold the unit'));
  assert.ok(!doc.blocks.some((b) => b.text === 'Unused template'));
});
