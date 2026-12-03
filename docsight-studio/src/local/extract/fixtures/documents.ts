/**
 * Documents for the extraction tests, built from lines of text as the assemble stage would give them: text blocks
 * with a box per word, tables with a box per cell, keys with their values. `extract-golden.json` holds what
 * docsight's own `extract`, `verify` and `decide` stages make of the same documents (scratch harness
 * `run_pipeline.py`, docsight branch `hosted-mode`).
 *
 * Identifiers are the published examples: IBANs of ISO 13616 and the SWIFT IBAN registry, creditor references of
 * ISO 11649, the QR reference of the Swiss implementation guidelines, VAT numbers from python-stdnum's tests.
 */
import type {
  BBox, CascadeLevel, Document, Element, KeyValue, Table, TaskSpec, TextBlock, TextRole, Token,
} from '@/api/types'

import { planTask } from '../planner'

const CHAR = 0.0075 // width of one character, as a share of the page
const LINE = 0.0175 // height of one line
const HEIGHT = 0.0125 // height of a word's box

const round = (x: number): number => Math.round(x * 1e6) / 1e6

function union(boxes: readonly BBox[]): BBox {
  return {
    x0: Math.min(...boxes.map((b) => b.x0)), y0: Math.min(...boxes.map((b) => b.y0)),
    x1: Math.max(...boxes.map((b) => b.x1)), y1: Math.max(...boxes.map((b) => b.y1)),
  }
}

function box(x: number, y: number, chars: number): BBox {
  return { x0: round(x), y0: round(y), x1: round(x + chars * CHAR), y1: round(y + HEIGHT) }
}

function provenance(level: CascadeLevel): TextBlock['provenance'] {
  return { engine: level ? 'ocr.tesseract' : 'pdf.pdfium', engine_version: 'test', level,
    stage_run_id: 'sr_00000000000000000000000000000001', model: null }
}

/** Where an element sits: page, reading order, top-left corner, and the cascade level that read it. */
export interface Place {
  page?: number
  order: number
  x?: number
  y: number
  level?: CascadeLevel
}

/** A text block whose words each have a box, one line under the other. */
export function text(id: string, lines: readonly string[], at: Place, role: TextRole = 'paragraph'): TextBlock {
  const level = at.level ?? 0
  const x = at.x ?? 0.1
  const tokens: Token[] = []
  lines.forEach((line, row) => {
    for (const match of line.matchAll(/\S+/gu)) {
      tokens.push({ text: match[0], bbox: box(x + match.index * CHAR, at.y + row * LINE, [...match[0]].length),
        confidence: level ? 0.91 : null })
    }
  })
  return {
    id, page: at.page ?? 1, bbox: union(tokens.map((t) => t.bbox)), order: at.order, text: lines.join('\n'),
    confidence: null, source: level ? 'ocr' : 'native', provenance: provenance(level), alternatives: [], kind: 'text',
    role, level: null, handwritten: false, tokens,
  }
}

/** A table with a box per cell; the first row is the header. */
export function table(id: string, rows: readonly (readonly string[])[], at: Place, width = 0.16): Table {
  const level = at.level ?? 0
  const x = at.x ?? 0.1
  const cells: Table['cells'] = rows.flatMap((cells, row) => cells.map((cell, col) => ({
    row, col, row_span: 1, col_span: 1, text: cell, header: row === 0,
    bbox: { x0: round(x + col * width), y0: round(at.y + row * LINE), x1: round(x + (col + 1) * width),
      y1: round(at.y + (row + 1) * LINE) },
    confidence: null,
  })))
  return {
    id, page: at.page ?? 1, bbox: union(cells.flatMap((c) => (c.bbox ? [c.bbox] : []))), order: at.order,
    text: rows.map((cells) => cells.join(' ')).join('\n'), confidence: null, source: level ? 'ocr' : 'native',
    provenance: provenance(level), alternatives: [], kind: 'table', n_rows: rows.length,
    n_cols: Math.max(...rows.map((r) => r.length)), cells, continued_from: null,
  }
}

/** A key and its value, as a form field is read. */
export function keyValue(id: string, key: string, value: string, at: Place): KeyValue {
  const level = at.level ?? 0
  const x = at.x ?? 0.1
  const keyBox = box(x, at.y, [...key].length)
  const valueBox = box(x + 0.3, at.y, [...value].length)
  return {
    id, page: at.page ?? 1, bbox: union([keyBox, valueBox]), order: at.order, text: '', confidence: null,
    source: level ? 'ocr' : 'native', provenance: provenance(level), alternatives: [], kind: 'key_value', key, value,
    value_bbox: valueBox,
  }
}

/** A document of A4 pages with its elements. */
export function document(docId: string, languages: readonly string[], elements: readonly Element[], scanned = false):
  Document {
  const pages = Math.max(1, ...elements.map((e) => e.page))
  return {
    schema_version: 1, doc_id: docId,
    source: { sha256: docId.padEnd(64, '0'), path: `${docId}.pdf`, media_type: 'application/pdf', size: 1000,
      parent_sha256: null, duplicate_of: null, claimed_media_type: null },
    doc_type: null, languages: [...languages],
    pages: Array.from({ length: pages }, (_, i) => ({
      index: i + 1, width_pt: 595.276, height_pt: 841.89,
      image: { sha256: `${docId}${String(i + 1).padStart(4, '0')}`.padEnd(64, '0'), media_type: 'image/png', size: 1,
        name: `${docId}-p${String(i + 1).padStart(4, '0')}.png` },
      working_image: null,
      quality: { kind: scanned ? 'scan' : 'digital', dpi: 200, blur: 0, skew_deg: 0, rotation: 0, contrast: 0.8,
        has_text_layer: !scanned, text_layer_trusted: !scanned, handwriting_ratio: 0, languages: [...languages] },
      virtual: false,
    })),
    elements: [...elements], relations: [],
  }
}

/** A test case: the request (an ask planned by rules, or a task as given) and the document. */
export interface Case {
  name: string
  ask: string
  task?: TaskSpec
  document: Document
}

const EN_ASK = 'Read the invoice number, invoice date, due date, the supplier VAT number, currency, net amount, VAT ' +
  'rate, VAT amount, total, IBAN and payment reference; check that the totals add up'

function englishInvoice(docId: string, total: string, iban: string, level: CascadeLevel = 0,
  dates: readonly [string, string] = ['14 March 2026', '13 April 2026']): Document {
  const at = (order: number, y: number, x?: number): Place => ({ order, y, level, ...(x === undefined ? {} : { x }) })
  return document(docId, ['en'], [
    text('p0001-e001', ['Northwind Trading Ltd'], at(0, 0.06), 'heading'),
    text('p0001-e002', ['12 Harbour Street', 'London E1 6AN', 'VAT Reg No: GB 980 7806 84'], at(1, 0.09)),
    text('p0001-e003', ['INVOICE'], at(2, 0.17, 0.6), 'title'),
    text('p0001-e004', ['Invoice No: INV-2026-0042', `Invoice date: ${dates[0]}`, `Due date: ${dates[1]}`,
      'Currency: GBP'], at(3, 0.2, 0.55)),
    table('p0001-e005', [['Item', 'Description', 'Qty', 'Unit price', 'Amount'],
      ['1', 'Consulting', '10', '100.00', '1,000.00'], ['2', 'Travel', '1', '250.00', '250.00']], at(4, 0.32)),
    text('p0001-e006', ['Net amount 1,250.00', 'VAT 20% 250.00', `Total ${total}`], at(5, 0.42, 0.6)),
    text('p0001-e007', ['Please pay within 30 days.', 'Payment reference: RF18 5390 0754 7034', `IBAN: ${iban}`],
      at(6, 0.52)),
  ], level > 0)
}

function germanInvoice(docId: string, gross: string): Document {
  return document(docId, ['de'], [
    text('p0001-e001', ['Muster Handels GmbH', 'Hauptstraße 5', '10115 Berlin', 'USt-IdNr.: DE136695976'],
      { order: 0, y: 0.06 }),
    text('p0001-e002', ['Rechnung'], { order: 1, y: 0.16, x: 0.6 }, 'title'),
    text('p0001-e003', ['Rechnungsnummer: 2026-117', 'Rechnungsdatum: 15.03.2026', 'Fällig am: 14.04.2026',
      'Währung: EUR'], { order: 2, y: 0.19, x: 0.55 }),
    text('p0001-e004', ['Wir danken für Ihren Auftrag und berechnen die folgenden Leistungen.'], { order: 3, y: 0.3 }),
    text('p0001-e005', ['Nettobetrag 1.000,00 €', 'MwSt. 19 % 190,00 €', `Gesamtbetrag ${gross} €`],
      { order: 4, y: 0.4, x: 0.55 }),
    text('p0001-e006', ['Bitte überweisen Sie den Betrag auf das folgende Konto:', 'IBAN: DE89 3704 0044 0532 0130 00'],
      { order: 5, y: 0.5 }),
  ])
}

function statement(docId: string): Document {
  return document(docId, ['en'], [
    text('p0001-e001', ['Account statement', 'Statement period 1 March 2026 to 31 March 2026'], { order: 0, y: 0.06 }),
    text('p0001-e002', ['Opening balance 1,000.00', 'Closing balance 1,250.00'], { order: 1, y: 0.15 }),
    text('p0001-e003', ['IBAN: CH93 0076 2011 6238 5295 7'], { order: 2, y: 0.2 }),
  ])
}

/** The English request with checks named by hand: field checks, faults the runner reports, more record checks. */
function namedChecks(): TaskSpec {
  const task = planTask(EN_ASK)
  const named: Readonly<Record<string, string[]>> = {
    invoice_date: ['generic.date_plausible', 'finance.currency', 'nope.check', 'generic.support_judge'],
    due_date: ['generic.date_plausible'],
    iban: ['finance.iban_mod97', 'finance.iban_mod97'],
    reference: ['finance.creditor_reference'],
  }
  return {
    ...task,
    fields: task.fields.map((f) => ({ ...f, checks: named[f.name] ?? f.checks })),
    record_checks: ['finance.invoice_arithmetic', 'finance.currency', 'generic.sum', 'finance.mrz_check_digits',
      'finance.no_carried_forward', 'generic.table_grid', 'generic.date_plausible'],
  }
}

/** The cases whose outcome `extract-golden.json` records from docsight. */
export const CASES: readonly Case[] = [
  { name: 'en_invoice', ask: EN_ASK, document: englishInvoice('a1b2c3d4e5f60001', '1,500.00', 'GB82 WEST 1234 5698 7654 32') },
  {
    name: 'en_invoice_scanned_bad_iban', ask: EN_ASK,
    document: englishInvoice('a1b2c3d4e5f60002', '1,500.00', 'GB82 WEST 1234 5698 7654 33', 1),
  },
  {
    name: 'en_invoice_named_checks', ask: EN_ASK, task: namedChecks(),
    document: englishInvoice('a1b2c3d4e5f6000b', '1,500.00', 'GB82 WEST 1234 5698 7654 32', 0,
      ['03/04/2026', '17/04/2026']),
  },
  { name: 'en_invoice_wrong_total', ask: EN_ASK, document: englishInvoice('a1b2c3d4e5f60003', '1,520.00', 'GB82 WEST 1234 5698 7654 32') },
  {
    name: 'de_invoice',
    ask: 'Rechnungsnummer, Rechnungsdatum, Fälligkeitsdatum, Nettobetrag, MwSt, Gesamtbetrag und IBAN der Rechnung; ' +
      'prüfen, ob die Summen aufgehen',
    document: germanInvoice('a1b2c3d4e5f60004', '1.190,00'),
  },
  {
    name: 'de_invoice_wrong_total',
    ask: 'Rechnungsnummer, Nettobetrag, MwSt, Gesamtbetrag und IBAN der Rechnung; prüfen, ob die Summen aufgehen',
    document: germanInvoice('a1b2c3d4e5f60005', '1.209,00'),
  },
  {
    name: 'de_invoice_no_checks',
    ask: 'Rechnungsnummer, Rechnungsdatum und Gesamtbetrag der Rechnungen',
    document: germanInvoice('a1b2c3d4e5f60006', '1.190,00'),
  },
  {
    name: 'fr_invoice',
    ask: 'Numéro de facture, date de facture, montant HT, TVA, total TTC, IBAN et numéro de TVA du fournisseur',
    document: document('a1b2c3d4e5f60007', ['fr'], [
      text('p0001-e001', ['Atelier Durand SARL', '8 rue des Lilas', '75011 Paris', 'N° TVA : FR40303265045'],
        { order: 0, y: 0.06 }),
      text('p0001-e002', ['Facture'], { order: 1, y: 0.16, x: 0.6 }, 'title'),
      text('p0001-e003', ['Facture n° FA-2026-031', 'Date de facture : 2 mars 2026', 'Échéance : 1 avril 2026'],
        { order: 2, y: 0.19, x: 0.5 }),
      text('p0001-e004', ['Montant HT 1 028,75 EUR', 'TVA 20 % 205,75 EUR', 'Total TTC 1 234,50 EUR'],
        { order: 3, y: 0.35, x: 0.5 }),
      text('p0001-e005', ['Merci de régler par virement sur le compte suivant :',
        'IBAN : FR14 2004 1010 0505 0001 3M02 606'], { order: 4, y: 0.45 }),
    ]),
  },
  {
    name: 'it_invoice',
    ask: 'Numero fattura, data fattura, imponibile, IVA, totale e IBAN della fattura',
    document: document('a1b2c3d4e5f60008', ['it'], [
      text('p0001-e001', ['Rossi Forniture S.r.l.', 'Via Roma 10', '20121 Milano', 'P.IVA IT00743110157'],
        { order: 0, y: 0.06 }),
      text('p0001-e002', ['Fattura'], { order: 1, y: 0.16, x: 0.6 }, 'title'),
      text('p0001-e003', ['Fattura n. 45/2026', 'Data fattura: 05/02/2026', 'Scadenza: 07/03/2026'],
        { order: 2, y: 0.19, x: 0.5 }),
      text('p0001-e004', ['Imponibile 800,00', 'IVA 22% 176,00', 'Totale 976,00 EUR'], { order: 3, y: 0.35, x: 0.5 }),
      text('p0001-e005', ['Pagamento con bonifico bancario', 'IBAN IT60 X054 2811 1010 0000 0123 456'],
        { order: 4, y: 0.45 }),
    ]),
  },
  {
    name: 'ch_invoice_qr_reference',
    ask: 'Rechnungsnummer, Datum, Betrag, Währung, IBAN, Referenz und MWST-Nummer der Rechnung',
    document: document('a1b2c3d4e5f60009', ['de'], [
      text('p0001-e001', ['Alpen Software AG', 'Bahnhofstrasse 1', '8001 Zürich', 'CHE-109.322.551 MWST'],
        { order: 0, y: 0.06 }),
      text('p0001-e002', ['Rechnung'], { order: 1, y: 0.16, x: 0.6 }, 'title'),
      keyValue('p0001-e003', 'Rechnungsnummer', 'R-88017', { order: 2, y: 0.2 }),
      keyValue('p0001-e004', 'Rechnungsdatum', '31.01.2026', { order: 3, y: 0.22 }),
      table('p0001-e005', [['Position', 'Betrag'], ['Lizenz 2026', "CHF 1'200.00"], ['Total', "CHF 1'200.00"]],
        { order: 4, y: 0.3 }, 0.25),
      text('p0001-e006', ['Konto / Zahlbar an', 'CH44 3199 9123 0008 8901 2', 'Referenz',
        '21 00000 00003 13947 14300 09017'], { order: 5, y: 0.6 }),
    ]),
  },
  {
    name: 'ch_invoice_cash_rounding',
    ask: 'Rechnungsnummer, Nettobetrag, MWST-Satz, MWST, Gesamtbetrag und Währung der Rechnung; prüfen, ob die Beträge ' +
      'aufgehen',
    document: document('a1b2c3d4e5f6000c', ['de'], [
      text('p0001-e001', ['Bergbäckerei Huber', 'Dorfstrasse 3', '3800 Interlaken'], { order: 0, y: 0.06 }),
      text('p0001-e002', ['Rechnung Nr. 2026-0311', 'Datum: 11.03.2026', 'Währung: CHF'], { order: 1, y: 0.15, x: 0.55 }),
      text('p0001-e003', ["Nettobetrag CHF 1'000.00", 'MWST 8.1 % CHF 81.00', "Total CHF 1'081.05"],
        { order: 2, y: 0.3, x: 0.5 }),
    ]),
  },
  {
    name: 'en_invoice_two_pages_customer_vat',
    ask: 'Invoice number, invoice date, supplier VAT number, VAT amount and total of the invoice',
    document: document('a1b2c3d4e5f6000d', ['en'], [
      text('p0001-e001', ['Invoice', 'Invoice number: 7781', 'Invoice date: 2 February 2026'], { order: 0, y: 0.06 }),
      text('p0001-e002', ['Customer VAT: DE136695976', 'Supplier VAT: ATU13585627'], { order: 1, y: 0.2 }),
      text('p0002-e001', ['Summary of the invoice', 'VAT 175.00', 'Total due 1,050.00'],
        { page: 2, order: 0, y: 0.06 }),
    ]),
  },
  {
    name: 'statement_transactions_not_read',
    ask: 'Opening balance, closing balance and the transactions of the bank statement',
    document: statement('a1b2c3d4e5f6000e'),
  },
  { name: 'statement_asked_as_invoice', ask: 'Invoice number and total of each invoice', document: statement('a1b2c3d4e5f6000a') },
]
