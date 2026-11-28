/** A disclosed development case study from GNHK train row 31. GNHK supplies
 * transcripts; these four activity anchors were annotated for this audit.
 * This checks cited stage heads and cross-line detail, never frame recognition.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { exportGuide } from './app-export.mjs';
const dir = process.argv[2],
  data = JSON.parse(await readFile(join(dir, 'hand-dev.json'), 'utf8'));
const page = data.rows.find((r) => r.row === 31);
const expected = [
  ['determine', 'ability'],
  ['enable', 'schedule', 'appointments'],
  ['set', 'reminders', 'calendar'],
  ['set', 'processing', 'fees'],
];
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const g = await exportGuide(browser, [join(dir, page.file)], undefined, { handwriting: true });
  const blocks = new Map(g.sources.flatMap((s) => s.blocks.map((b) => [b.id, b])));
  const matched = [];
  let citationsValid = true;
  for (const stage of g.graph.stages) {
    for (const c of stage.citations)
      if (blocks.get(c.blockId)?.text.slice(c.start, c.end) !== c.quote) citationsValid = false;
    const words = (stage.title + ' ' + stage.row.actions).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
    const at = expected.findIndex(
      (anchors, i) => !matched.includes(i) && anchors.every((w) => words.includes(w)),
    );
    if (at >= 0) matched.push(at);
  }
  console.log(
    JSON.stringify(
      {
        file: page.file,
        sha256: page.sha256,
        gold: expected.length,
        proposed: g.graph.stages.length,
        correct: matched.length,
        inSourceOrder: matched.every((n, i) => !i || n > matched[i - 1]),
        citationsValid,
        browser: browser.version(),
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
