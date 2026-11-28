import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeDocumentFields } from '../../src/fields/index.ts';
import { inlineAmount } from '../../src/fields/receipt.ts';

const block = (id, text, bbox, confidence = 0.95, page = 1) => ({
  id,
  text,
  bbox,
  page,
  confidence,
  kind: 'text',
  method: 'ocr',
});
const fields = (blocks) => analyzeDocumentFields({ id: 'src', name: 'receipt.png', blocks });
test('visible amount pairs preserve currency, tax qualifier, sign and exact source block IDs', () => {
  const src = [
    block('tax', 'Tax 10%', [0.06, 0.2, 0.2, 0.24]),
    block('price', '-19,50', [0.64, 0.2, 0.8, 0.24]),
    block('cash', 'Cash: Rp. 50.000', [0.08, 0.45, 0.85, 0.5]),
  ];
  const { fields: found } = fields(src);
  assert.deepEqual(found.map((f) => [f.label, f.value, f.labelBlockId, f.valueBlockId]).sort(), [
    ['Cash', 'Rp. 50.000', 'cash', 'cash'],
    ['Tax 10%', '-19,50', 'tax', 'price'],
  ]);
  for (const bad of ['Total Quality Management', 'Cash drawer opens', 'Total 4.50 6.75'])
    assert.equal(inlineAmount(bad), undefined);
});
test('ambiguous columns, intervening labels and other pages never supply a payment amount', () => {
  const label = block('l', 'Total', [0.03, 0.18, 0.17, 0.22]),
    v = block('v', '4,000', [0.7, 0.18, 0.9, 0.22]);
  assert.equal(fields([label, v, block('v2', '5,200', [0.4, 0.18, 0.5, 0.22])]).fields.length, 0);
  assert.equal(fields([label, v, block('gap', 'estimated', [0.35, 0.18, 0.52, 0.22])]).fields.length, 0);
  assert.equal(fields([label, { ...v, page: 2 }]).fields.length, 0);
  assert.equal(fields([label, { ...v, confidence: 0.74 }]).reviewCandidates.length, 1);
});
