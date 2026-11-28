/** Measure original paper through the production file picker and exported evidence.
 * Pass the output of prepare-paper.py, a split, and pages or lines. Only the offline
 * scorer opens transcriptions. Set CUEVERIS_PAPER_DEBUG for local error inspection.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { exportGuide } from './app-export.mjs';

const [dir, split, mode = 'pages'] = process.argv.slice(2);
if (!/^(hand|receipt)-(dev|test)$/.test(split) || !['pages', 'lines'].includes(mode)) {
  throw new Error('Choose an available split and evaluation mode.');
}
const data = JSON.parse(await readFile(join(dir, split + '.json'), 'utf8'));
const hand = split.startsWith('hand');
assert.ok(hand || mode === 'pages');
const cases = mode === 'pages' ? data.rows : data.rows.flatMap((row) => row.lines);
const norm = (text) => text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
const tokens = (text) => norm(text).match(/[\p{L}\p{N}]+/gu) || [];
const pairKey = (item) =>
  JSON.stringify([
    norm(item.label)
      .replace(/[:：]\s*$/u, '')
      .trim(),
    norm(item.value),
  ]);
const browser = await chromium.launch({ channel: 'chrome', headless: true });

function edits(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 0; i < a.length; i++) {
    const row = [i + 1];
    for (let j = 0; j < b.length; j++)
      row.push(Math.min(row[j] + 1, prev[j + 1] + 1, prev[j] + Number(a[i] !== b[j])));
    prev = row;
  }
  return prev[b.length];
}

// A token must be correct on the correct patch of paper. A repeated word cannot
// match two annotations. Unannotated printed content can contribute to "proposed".
function locationScore(words, lines) {
  const refs = words.flatMap((word) => tokens(word.text).map((text) => ({ text, box: word.box })));
  const reads = lines.flatMap((line) => tokens(line.text).map((text) => ({ text, box: line.bbox })));
  const choices = [];
  for (const [i, g] of refs.entries())
    for (const [j, r] of reads.entries()) {
      if (r.text !== g.text || !r.box) continue;
      const [x, y, right, bottom] = g.box,
        [l, t, rr, bb] = r.box;
      const area = (right - x) * (bottom - y);
      if (
        area <= 0 ||
        (Math.max(0, Math.min(bottom, bb) - Math.max(y, t)) *
          Math.max(0, Math.min(right, rr) - Math.max(x, l))) /
          area <
          0.4
      )
        continue;
      choices.push({ i, j, dy: Math.abs(y + bottom - t - bb) });
    }
  const seen = new Set(),
    used = new Set();
  for (const c of choices.sort((a, b) => a.dy - b.dy)) {
    if (seen.has(c.i) || used.has(c.j)) continue;
    seen.add(c.i);
    used.add(c.j);
  }
  return { gold: refs.length, proposed: reads.length, correct: seen.size };
}

function exactPairs(expected, actual) {
  const remaining = expected.map(pairKey);
  let correct = 0;
  for (const field of actual) {
    const i = remaining.indexOf(pairKey(field));
    if (i >= 0) {
      remaining.splice(i, 1);
      correct++;
    }
  }
  return { gold: expected.length, proposed: actual.length, correct };
}

function lineScore(expected, blocks) {
  const text = norm(
    [...blocks]
      .sort((a, b) => (a.bbox?.[0] ?? 0) - (b.bbox?.[0] ?? 0))
      .map((b) => b.text)
      .join(' '),
  );
  const ref = norm(expected),
    words = (s) => s.split(' ').filter(Boolean);
  return {
    characters: [...ref].length,
    characterErrors: edits([...ref], [...text]),
    words: words(ref).length,
    wordErrors: edits(words(ref), words(text)),
    lines: 1,
    exact: Number(ref === text),
  };
}

try {
  const results = [],
    debug = [];
  const origin = process.env.CUEVERIS_BENCH_ORIGIN || 'http://127.0.0.1:8101';
  const handwriting = hand && process.env.CUEVERIS_PAPER_PRINT_ONLY !== '1';
  const start = performance.now();
  // Reuse reader weights within small real-world import batches. Scope every score
  // to its source and count failed/empty files in the denominator.
  for (let i = 0; i < cases.length; i += 4) {
    const batch = cases.slice(i, i + 4);
    const guide = await exportGuide(
      browser,
      batch.map((c) => join(dir, c.file)),
      origin,
      { handwriting },
    );
    for (const target of batch) {
      const source = guide.sources.find((s) => s.name === target.file);
      const blocks = (source?.blocks || []).filter((b) => b.method === 'ocr' && b.kind !== 'diagram');
      const fields = guide.documentFields.filter((f) => f.sourceId === source?.id);
      const metric =
        mode === 'lines'
          ? lineScore(target.text, blocks)
          : hand
            ? locationScore(target.words, blocks)
            : exactPairs(target.pairs, fields);
      results.push({
        file: target.file,
        sha256:
          target.sha256 ||
          createHash('sha256')
            .update(await readFile(join(dir, target.file)))
            .digest('hex'),
        imported: Boolean(source),
        ...metric,
      });
      if (process.env.CUEVERIS_PAPER_DEBUG)
        debug.push({
          name: target.file,
          blocks,
          fields,
          warnings: source?.warnings,
          notices: guide.notices,
        });
    }
  }
  if (process.env.CUEVERIS_PAPER_DEBUG)
    await writeFile(process.env.CUEVERIS_PAPER_DEBUG, JSON.stringify(debug));
  const total = {};
  for (const row of results)
    for (const [key, value] of Object.entries(row))
      if (typeof value === 'number') total[key] = (total[key] || 0) + value;
  console.log(
    JSON.stringify(
      {
        split,
        mode,
        handwriting,
        browser: browser.version(),
        elapsedMs: Math.round(performance.now() - start),
        source: data.source,
        results,
        total,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
