/**
 * The planner's words in English, German, French and Italian, verbatim from `planning/vocabulary.py`.
 *
 * Phrases are matched after NFKC and case folding at word starts, longest first, and a matched span is consumed,
 * so "VAT number" is the supplier's VAT id and not also the VAT amount.
 */

export const TASK_CUES = {
  convert: ['convert', 'markdown', 'to json', 'to html', 'ocr', 'plain text', 'umwandeln', 'konvertier',
    'convertir', 'converti', 'trasforma in'],
  compare: ['compare', 'differences between', 'vergleich', 'compar', 'confront'],
  classify: ['sort', 'by document type', 'classify', 'what kind of document', 'sortier', 'klassifizier',
    'trier', 'classer', 'classifica', 'ordina'],
  summarise: ['summari', 'zusammenfass', 'résum', 'riassum', 'sintetizz'],
  find: ['find every', 'find all', 'locate', 'finde alle', 'trouve', 'trova'],
  extract: ['extract', 'list ', 'give me', 'for each', 'from every', 'pull out', 'extrahier', 'liste ',
    'gib mir', 'extraire', 'donne-moi', 'estrai', 'elenca', 'dammi'],
  answer: ['which ', 'what ', 'who ', 'when ', 'is there', 'are there', 'does ', 'how much', 'welche',
    'was ', 'wer ', 'gibt es', 'quel', 'qui ', 'est-ce', 'quale', 'quali', 'chi ', "c'è"],
} as const satisfies Record<string, readonly string[]>

/** A request that names one of these wants the record's arithmetic checked. */
export const ARITHMETIC_CUES: readonly string[] = [
  'add up', 'adds up', 'do not add up', "don't add up", 'reconcile', 'sum up', 'sums', 'arithmetic',
  'aufgehen', 'stimmen nicht', 'addier', 'abstimm', 'summe', 'additionn', 'rapproch', 'ne correspond',
  'somma', 'quadr', 'tornano',
]

export const HANDWRITING_CUES: readonly string[] = ['handwrit', 'handschrift', 'manuscrit', 'a mano', 'scritto a mano']

export const DOC_TYPE_WORDS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['finance.invoice', ['invoice', 'invoices', 'bill', 'bills', 'rechnung', 'rechnungen', 'facture', 'factures',
    'fattura', 'fatture']],
  ['finance.bank_statement', ['bank statement', 'bank statements', 'account statement', 'statement',
    'statements', 'kontoauszug', 'kontoauszüge', 'relevé', 'relevés', 'estratto conto', 'estratti conto']],
  ['finance.receipt', ['receipt', 'receipts', 'quittung', 'kassenbon', 'reçu', 'scontrino']],
  ['finance.passport', ['passport', 'passports', 'reisepass', 'passeport', 'passaporto']],
  ['plans.drawing', ['drawing', 'drawings', 'title block', 'zeichnung', 'plan', 'dessin', 'disegno']],
  ['plans.schedule', ['project plan', 'schedule', 'terminplan', 'planning', 'cronoprogramma']],
  ['chemistry.lab_notebook_page', ['notebook', 'experiment', 'experiments', 'laborjournal', 'cahier de labo',
    'quaderno']],
  ['chemistry.reaction_scheme', ['reaction scheme', 'reaction schemes', 'reaktionsschema', 'schéma réactionnel']],
]

export const FIELD_WORDS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['invoice_number', ['invoice number', 'invoice no', 'invoice numbers', 'rechnungsnummer', 'rechnungs-nr',
    'numéro de facture', 'numero fattura', 'numero di fattura']],
  ['invoice_date', ['invoice date', 'date', 'dates', 'rechnungsdatum', 'datum', 'date de facture',
    'data fattura', 'data']],
  ['due_date', ['due date', 'payment due', 'fälligkeit', 'fällig', 'échéance', 'scadenza']],
  ['supplier_name', ['supplier', 'vendor', 'seller', 'issuer', 'lieferant', 'rechnungssteller', 'fournisseur',
    'fornitore']],
  ['supplier_vat_id', ['vat number', 'vat id', 'vat no', 'vat registration', 'tax id', 'ust-idnr', 'ust-id',
    'mwst-nummer', 'mwst-nr', 'uid', 'numéro de tva', 'n° tva', 'partita iva']],
  ['customer_name', ['customer', 'buyer', 'client', 'kunde', 'empfänger', 'cliente', 'acheteur']],
  ['currency', ['currency', 'währung', 'devise', 'monnaie', 'valuta']],
  ['net_amount', ['net amount', 'net', 'subtotal', 'nettobetrag', 'netto', 'montant ht', 'hors taxe',
    'imponibile']],
  ['vat_rate', ['vat rate', 'tax rate', 'mwst-satz', 'steuersatz', 'taux de tva', 'aliquota']],
  ['vat_amount', ['vat amount', 'vat', 'tax', 'sales tax', 'mwst', 'mehrwertsteuer', 'ust', 'tva', 'iva']],
  ['total_amount', ['total amount', 'total', 'totals', 'grand total', 'gross', 'amount due', 'gesamtbetrag',
    'endbetrag', 'brutto', 'montant total', 'ttc', 'totale', 'importo totale']],
  ['iban', ['iban']],
  ['reference', ['payment reference', 'reference', 'referenz', 'référence', 'riferimento']],
  ['line_items', ['line items', 'lines', 'positions', 'positionen', 'lignes', 'righe']],
  ['opening_balance', ['opening balance', 'previous balance', 'anfangssaldo', 'saldo alt', 'solde initial',
    'ancien solde', 'saldo iniziale']],
  ['closing_balance', ['closing balance', 'new balance', 'endsaldo', 'schlusssaldo', 'saldo neu',
    'solde final', 'nouveau solde', 'saldo finale']],
  ['transactions', ['transactions', 'bookings', 'movements', 'buchungen', 'umsätze', 'opérations',
    'mouvements', 'movimenti', 'operazioni']],
  ['account_holder', ['account holder', 'kontoinhaber', 'titulaire', 'intestatario']],
  ['period_start', ['period start', 'from date']],
  ['period_end', ['period end', 'to date']],
  ['sheet_number', ['sheet number', 'sheet no', 'blattnummer', 'plan-nr', 'numéro de feuille', 'numero foglio']],
  ['title', ['title', 'titel', 'titre', 'titolo']],
  ['revision', ['revision', 'rev', 'index', 'indice', 'revisione']],
  ['scale', ['scale', 'massstab', 'maßstab', 'échelle', 'scala']],
]

/** The check ids the registry has (pyproject `docsight.checks` entry points); a plan names no other. */
export const KNOWN_CHECKS: ReadonlySet<string> = new Set([
  'chemistry.cas_checksum', 'chemistry.conditions_plausible', 'chemistry.formula_matches', 'chemistry.smiles_valid',
  'chemistry.stoichiometry', 'chemistry.unit', 'chemistry.yield_range', 'finance.ahv_ean13',
  'finance.creditor_reference', 'finance.currency', 'finance.duplicate_invoice', 'finance.iban_mod97',
  'finance.invoice_arithmetic', 'finance.luhn', 'finance.mrz_check_digits', 'finance.name_matches',
  'finance.no_carried_forward', 'finance.payload_matches_page', 'finance.qr_reference', 'finance.statement_reconciles',
  'finance.vat_id', 'generic.cross_document', 'generic.date_order', 'generic.date_plausible', 'generic.engines_agree',
  'generic.evidence_found', 'generic.number_format', 'generic.schema', 'generic.self_consistency', 'generic.sum',
  'generic.support_judge', 'generic.table_grid', 'generic.unit', 'generic.value_in_quote', 'plans.areas_sum',
  'plans.budget_sum', 'plans.dates_order', 'plans.dimension_chain', 'plans.duration_consistent',
  'plans.inside_project_range', 'plans.no_cycles', 'plans.number_pattern', 'plans.predecessors_exist',
  'plans.revisions_ordered', 'plans.scale_format', 'plans.sheet_set_complete',
])
