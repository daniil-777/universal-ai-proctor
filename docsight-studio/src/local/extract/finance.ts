/**
 * The finance pack's data: document types with their cues (`packs/finance/doc_types.py`), schemas
 * (`packs/finance/schemas.py`) and the label words of the label finder (`packs/finance/vocabulary.py`), verbatim.
 * Payload selectors are left out: the browser build reads no payloads, so no type is ever settled by one.
 */
import type { FieldSpec } from '@/api/types'

/** `core/packs_specs.py` LayoutCue: what must hold on one page. */
export interface LayoutCue {
  description: string
  element: string | null
  pattern: RegExp | null
  /** The centre of the element must lie in this part of the page. */
  region?: { x0: number; y0: number; x1: number; y1: number } | null
  /** The page's long side must be at least this long. */
  minLongSideMm?: number | null
}

/** `core/packs_specs.py` DocTypeSpec, without payloads. */
export interface DocTypeSpec {
  id: string
  description: string
  keywords: Record<string, readonly string[]>
  layout: readonly LayoutCue[]
  schemas: readonly string[]
}

/** `core/packs_specs.py` SchemaSpec. */
export interface SchemaSpec {
  name: string
  description: string
  doc_types: readonly string[]
  fields: readonly FieldSpec[]
  parts: Record<string, readonly FieldSpec[]>
  record_checks: readonly string[]
  group_by: 'document' | 'page' | 'record' | 'corpus'
}

const TD3: LayoutCue = {
  description: 'a TD3 machine-readable zone', element: 'text', pattern: /^P[A-Z<][A-Z<]{3}[A-Z0-9<]{39}$/m,
}
const TD1_TD2: LayoutCue = {
  description: 'a TD1 or TD2 machine-readable zone', element: 'text',
  pattern: /^[IAC][A-Z<][A-Z<]{3}(?:[A-Z0-9<]{25}|[A-Z0-9<]{31})$/m,
}
const TABLE: LayoutCue = { description: 'a table', element: 'table', pattern: null }
const QR_CODE: LayoutCue = { description: 'a QR code', element: 'figure:barcode', pattern: null }

/** Every document type of the pack, sorted by id as `PackCatalogue.doc_types()` returns them. */
export const DOC_TYPES: readonly DocTypeSpec[] = [
  {
    id: 'finance.account_opening', description: "An account-opening form with the client's details.",
    keywords: { en: ['Account opening', 'Opening of an account', 'Customer profile'],
      de: ['Kontoeröffnung', 'Eröffnungsantrag', 'Kundenprofil'],
      fr: ['Ouverture de compte', 'Profil client'],
      it: ['Apertura conto', 'Apertura di un conto', 'Profilo cliente'] },
    layout: [], schemas: ['finance.account_opening'],
  },
  {
    id: 'finance.annual_report', description: 'An annual report with financial statements.',
    keywords: { en: ['Annual report', 'Balance sheet', 'Income statement', 'Cash flow statement'],
      de: ['Geschäftsbericht', 'Jahresbericht', 'Bilanz', 'Erfolgsrechnung'],
      fr: ['Rapport annuel', 'Bilan', 'Compte de résultat'],
      it: ['Rapporto annuale', 'Relazione annuale', 'Bilancio', 'Conto economico'] },
    layout: [], schemas: [],
  },
  {
    id: 'finance.bank_statement', description: 'A bank statement: balances and the bookings of an account.',
    keywords: { en: ['Account statement', 'Statement period', 'Opening balance', 'Closing balance',
      'Balance carried forward'],
    de: ['Kontoauszug', 'Anfangssaldo', 'Endsaldo', 'Buchungstext', 'Übertrag'],
    fr: ['Relevé de compte', 'Solde initial', 'Solde final', 'Libellé', 'Solde reporté'],
    it: ['Estratto conto', 'Saldo iniziale', 'Saldo finale', 'Saldo riportato'] },
    layout: [TABLE], schemas: ['finance.statement'],
  },
  {
    id: 'finance.beneficial_owner', description: 'A declaration of the beneficial owner of assets or a company.',
    keywords: { en: ['Beneficial owner', 'Controlling person'],
      de: ['Wirtschaftlich berechtigte Person', 'Kontrollinhaber', 'Formular A'],
      fr: ['Ayant droit économique', 'Détenteur du contrôle', 'Formulaire A'],
      it: ['Avente diritto economico', 'Detentore del controllo', 'Modulo A'] },
    layout: [], schemas: ['finance.account_opening'],
  },
  {
    id: 'finance.commercial_register', description: 'An extract of the commercial register for a company.',
    keywords: { en: ['Commercial register', 'Register of companies', 'Company number'],
      de: ['Handelsregister', 'Handelsregisterauszug', 'Amtsgericht'],
      fr: ['Registre du commerce', 'Extrait du registre', 'Kbis'],
      it: ['Registro di commercio', 'Registro delle imprese', 'Visura camerale'] },
    layout: [], schemas: [],
  },
  {
    id: 'finance.contract', description: 'A contract or agreement between parties.',
    keywords: { en: ['Agreement', 'Contract', 'Notice period', 'Terms and conditions'],
      de: ['Vertrag', 'Vereinbarung', 'Kündigungsfrist'],
      fr: ['Contrat', 'Convention', 'Délai de résiliation'],
      it: ['Contratto', 'Accordo', 'Termine di disdetta'] },
    layout: [], schemas: [],
  },
  {
    id: 'finance.identity_card', description: 'An identity card with a machine-readable zone (TD1 or TD2).',
    keywords: { en: ['Identity card', 'ID card'], de: ['Identitätskarte', 'Personalausweis'],
      fr: ["Carte d'identité"], it: ["Carta d'identità"] },
    layout: [TD1_TD2], schemas: ['finance.identity_document'],
  },
  {
    id: 'finance.invoice', description: 'An invoice: a supplier asks a customer to pay for goods or services.',
    keywords: { en: ['Invoice', 'Invoice number', 'Invoice date', 'Bill to', 'VAT', 'Total due'],
      de: ['Rechnung', 'Rechnungsnummer', 'Rechnungsdatum', 'MwSt.', 'Gesamtbetrag', 'USt-IdNr.'],
      fr: ['Facture', 'Numéro de facture', 'Date de facture', 'Montant HT', 'TVA', 'Montant total'],
      it: ['Fattura', 'Numero fattura', 'Data fattura', 'Imponibile', 'IVA', 'Partita IVA'] },
    layout: [TABLE], schemas: ['finance.invoice.basic', 'finance.invoice.lines'],
  },
  {
    id: 'finance.passport', description: 'The data page of a passport with a machine-readable zone.',
    keywords: { en: ['Passport', 'Surname', 'Given names', 'Nationality', 'Date of expiry'],
      de: ['Reisepass', 'Pass', 'Staatsangehörigkeit', 'Gültig bis'],
      fr: ['Passeport', 'Nationalité', "Date d'expiration"],
      it: ['Passaporto', 'Cittadinanza', 'Data di scadenza'] },
    layout: [TD3], schemas: ['finance.identity_document'],
  },
  {
    id: 'finance.payment_order', description: 'A payment order or credit transfer file a customer gives a bank.',
    keywords: { en: ['Payment order', 'Credit transfer', 'Beneficiary'],
      de: ['Zahlungsauftrag', 'Überweisung', 'Begünstigter'],
      fr: ['Ordre de paiement', 'Virement', 'Bénéficiaire'],
      it: ['Ordine di pagamento', 'Bonifico', 'Beneficiario'] },
    layout: [], schemas: ['finance.payment'],
  },
  {
    id: 'finance.payslip', description: 'A payslip: gross pay, deductions and net pay of an employee.',
    keywords: { en: ['Payslip', 'Pay slip', 'Gross salary', 'Net salary', 'Deductions'],
      de: ['Lohnabrechnung', 'Gehaltsabrechnung', 'Bruttolohn', 'Nettolohn'],
      fr: ['Fiche de salaire', 'Bulletin de salaire', 'Salaire brut', 'Salaire net'],
      it: ['Busta paga', 'Cedolino', 'Salario lordo', 'Salario netto'] },
    layout: [], schemas: [],
  },
  {
    id: 'finance.qr_bill', description: 'A Swiss QR-bill: a payment part with a Swiss QR code and a receipt.',
    keywords: { en: ['Payment part', 'Account / Payable to', 'Payable by', 'Acceptance point'],
      de: ['Zahlteil', 'Konto / Zahlbar an', 'Zahlbar durch', 'Annahmestelle', 'Empfangsschein'],
      fr: ['Section paiement', 'Compte / Payable à', 'Payable par', 'Point de dépôt', 'Récépissé'],
      it: ['Sezione pagamento', 'Conto / Pagabile a', 'Pagabile da', 'Punto di accettazione'] },
    layout: [QR_CODE], schemas: ['finance.payment'],
  },
  {
    id: 'finance.receipt', description: 'A receipt for a payment already made, such as a till receipt.',
    keywords: { en: ['Receipt', 'Cash', 'Change', 'Thank you for your purchase'],
      de: ['Quittung', 'Kassenbon', 'Rückgeld', 'Barzahlung'],
      fr: ['Reçu', 'Ticket de caisse', 'Espèces', 'Rendu'],
      it: ['Scontrino', 'Ricevuta fiscale', 'Contanti', 'Resto'] },
    layout: [], schemas: ['finance.invoice.basic'],
  },
  {
    id: 'finance.tax_form', description: 'A tax form or tax return.',
    keywords: { en: ['Tax return', 'Taxable income', 'Tax year'],
      de: ['Steuererklärung', 'Steuerbares Einkommen', 'Steuerjahr'],
      fr: ["Déclaration d'impôt", 'Revenu imposable', 'Année fiscale'],
      it: ["Dichiarazione d'imposta", 'Reddito imponibile', 'Anno fiscale'] },
    layout: [], schemas: [],
  },
  {
    id: 'finance.term_sheet', description: 'A term sheet of a financial product or a loan.',
    keywords: { en: ['Term sheet', 'Indicative terms', 'Issuer', 'Maturity', 'Coupon'],
      de: ['Termsheet', 'Emittent', 'Laufzeit', 'Kupon'],
      fr: ['Term sheet', 'Émetteur', 'Coupon', 'Conditions indicatives'],
      it: ['Term sheet', 'Emittente', 'Cedola', 'Condizioni indicative'] },
    layout: [], schemas: [],
  },
]

type Kind = FieldSpec['type']

function f(name: string, description: string, type: Kind = 'string', more: Partial<FieldSpec> = {}): FieldSpec {
  return { name, description, type, unit: null, required: false, critical: false, hints: [], checks: [], ...more }
}

function invoiceFields(): FieldSpec[] {
  return [
    f('invoice_number', 'The invoice number as printed', 'string', { required: true, critical: true }),
    f('invoice_date', 'The date the invoice was issued', 'date', { required: true }),
    f('due_date', 'The date the payment is due', 'date'),
    f('supplier_name', 'The name of the supplier who issues the invoice', 'string', { required: true }),
    f('supplier_vat_id', "The supplier's VAT number, without spaces", 'string', { checks: ['finance.vat_id'] }),
    f('customer_name', 'The name of the customer the invoice is addressed to'),
    f('currency', 'The ISO 4217 code of the invoice currency', 'string', { required: true }),
    f('net_amount', 'The total before VAT', 'number'),
    f('vat_rate', 'The VAT rate in per cent, when one rate applies', 'number', { unit: '%' }),
    f('vat_amount', 'The VAT amount', 'number'),
    f('total_amount', 'The total including VAT', 'number', { required: true, critical: true }),
    f('iban', 'The IBAN to pay to, without spaces', 'string', { checks: ['finance.iban_mod97'], critical: true }),
    f('reference', 'The payment reference, without spaces'),
  ]
}

function transferFields(): FieldSpec[] {
  const words: ReadonlyArray<readonly [string, string]> = [
    ['name', 'name'],
    ['address_type', 'address type: S (structured; K was removed in IG 2.3)'],
    ['street', 'street'],
    ['building_number', 'building number'],
    ['address_line1', 'first address line'],
    ['address_line2', 'second address line'],
    ['postal_code', 'postal code'],
    ['town', 'town'],
    ['country', 'country code'],
    ['bic', "bank's BIC"],
  ]
  const party = ['creditor', 'debtor'].flatMap((side) => words.map(([name, text]) => f(`${side}_${name}`,
    `The ${side}'s ${text}`)))
  return [
    f('iban', 'The IBAN of the account paid to, without spaces', 'string',
      { checks: ['finance.iban_mod97'], critical: true }),
    ...party,
    f('account_number', 'The account paid to, when it is no IBAN'),
    f('debtor_iban', 'The IBAN of the account paid from', 'string', { checks: ['finance.iban_mod97'] }),
    f('debtor_account_number', 'The account paid from, when it is no IBAN'),
    f('amount', 'The amount to pay', 'number', { critical: true }),
    f('currency', 'The ISO 4217 code of the amount', 'string', { required: true }),
    f('reference_type', 'QRR, SCOR or NON on a QR-bill'),
    f('reference', 'The payment reference, without spaces'),
    f('message', 'The unstructured message to the payee'),
    f('bill_information', 'The billing information of a QR-bill'),
    f('alternative_procedure_1', 'The first alternative procedure of a QR-bill'),
    f('alternative_procedure_2', 'The second alternative procedure of a QR-bill'),
    f('execution_date', 'The requested execution date', 'date'),
    f('end_to_end_id', 'The end-to-end identification of a transfer'),
    f('message_id', 'The identification of the payment file'),
    f('payment_information_id', 'The identification of the payment block'),
  ]
}

/** The six schemas of the pack, sorted by name as `PackCatalogue.schemas()` returns them. */
export const SCHEMAS: readonly SchemaSpec[] = [
  {
    name: 'finance.account_opening', description: 'An account-opening or beneficial-owner form.',
    doc_types: ['finance.account_opening', 'finance.beneficial_owner'],
    fields: [f('full_name', "The client's full name", 'string', { required: true }),
      f('date_of_birth', 'The date of birth', 'date'), f('nationality', 'The nationality'),
      f('address', 'The postal address'),
      f('ahv_number', 'The Swiss social security number', 'string', { checks: ['finance.ahv_ean13'] }),
      f('company_name', "The company's name, when the client is one"),
      f('company_id', "The company's registration number"),
      f('iban', 'The IBAN of the account', 'string', { checks: ['finance.iban_mod97'] }),
      f('currency', 'The ISO 4217 code of the account'),
      f('signing_date', 'The date the form was signed', 'date'),
      f('signature_present', 'Whether the form is signed', 'boolean'),
      f('beneficial_owners', 'The beneficial owners', 'list')],
    parts: { beneficial_owners: [f('name', "The beneficial owner's name"), f('date_of_birth', 'The date of birth', 'date'),
      f('nationality', 'The nationality'), f('address', 'The address'),
      f('share', 'The share held, in per cent', 'number', { unit: '%' })] },
    record_checks: ['finance.currency'], group_by: 'document',
  },
  {
    name: 'finance.identity_document', description: 'The data of a passport or identity card.',
    doc_types: ['finance.passport', 'finance.identity_card'],
    fields: [f('document_type', 'The document code, such as P'), f('issuing_state', 'The issuing state'),
      f('document_number', 'The document number', 'string', { required: true, critical: true }),
      f('surname', 'The surname'), f('given_names', 'The given names'),
      f('nationality', 'The nationality code'), f('date_of_birth', 'The date of birth', 'date'),
      f('sex', 'M, F or X'), f('date_of_expiry', 'The date of expiry', 'date'),
      f('date_of_issue', 'The date of issue', 'date'), f('authority', 'The issuing authority'),
      f('personal_number', 'The personal number or optional data'),
      f('mrz_line1', 'The first line of the machine-readable zone, exactly as printed'),
      f('mrz_line2', 'The second line of the machine-readable zone'),
      f('mrz_line3', 'The third line of a TD1 zone')],
    parts: {}, record_checks: ['finance.mrz_check_digits'], group_by: 'document',
  },
  {
    name: 'finance.invoice.basic', description: 'The header and totals of an invoice or a receipt.',
    doc_types: ['finance.invoice', 'finance.receipt'], fields: invoiceFields(), parts: {},
    record_checks: ['finance.invoice_arithmetic', 'finance.currency'], group_by: 'document',
  },
  {
    name: 'finance.invoice.lines', description: 'An invoice with its line items.',
    doc_types: ['finance.invoice'],
    fields: [...invoiceFields(), f('type_code', 'The invoice type code (380 invoice, 381 credit note)'),
      f('lines_total', 'The sum of the line amounts as stated', 'number'),
      f('amount_due', 'The amount still to pay', 'number'),
      f('allowances_total', 'The sum of the allowances on document level (BT-107)', 'number'),
      f('charges_total', 'The sum of the charges on document level (BT-108)', 'number'),
      f('prepaid_amount', 'The amount paid in advance (BT-113)', 'number'),
      f('rounding_amount', 'The rounding of the amount due (BT-114)', 'number'),
      f('line_items', 'The lines of the invoice', 'list')],
    parts: { line_items: [f('description', 'What was sold'), f('quantity', 'How many', 'number'),
      f('unit_price', 'The price of one', 'number'), f('amount', 'The amount of the line', 'number')] },
    record_checks: ['finance.invoice_arithmetic', 'finance.currency'], group_by: 'document',
  },
  {
    name: 'finance.payment', description: 'A payment: a QR-bill or a credit transfer of a payment file.',
    doc_types: ['finance.payment_order', 'finance.qr_bill'], fields: transferFields(), parts: {},
    record_checks: ['finance.currency', 'finance.payload_matches_page'], group_by: 'record',
  },
  {
    name: 'finance.statement', description: 'A bank statement: account, period, balances and transactions.',
    doc_types: ['finance.bank_statement'],
    fields: [f('statement_id', 'The identification of the statement'),
      f('statement_number', 'The sequential number of the statement'),
      f('bank_name', 'The name of the bank'), f('bic', "The bank's BIC"),
      f('account_holder', 'The name of the account holder'),
      f('iban', 'The IBAN of the account, without spaces', 'string', { checks: ['finance.iban_mod97'], critical: true }),
      f('account_number', 'The account number when there is no IBAN'),
      f('currency', 'The ISO 4217 code of the account', 'string', { required: true }),
      f('period_start', 'The first day of the statement period', 'date'),
      f('period_end', 'The last day of the statement period', 'date'),
      f('opening_balance', 'The balance at the start of the period', 'number', { required: true, critical: true }),
      f('opening_date', 'The date of the opening balance', 'date'),
      f('closing_balance', 'The balance at the end of the period', 'number', { required: true, critical: true }),
      f('closing_date', 'The date of the closing balance', 'date'),
      f('transactions', 'The bookings; carried-forward lines are not bookings', 'list')],
    parts: { transactions: [f('date', 'The booking date', 'date'), f('value_date', 'The value date', 'date'),
      f('description', 'The text of the booking'), f('amount', 'The amount; negative for a debit', 'number'),
      f('balance', 'The balance printed after the booking', 'number'), f('reference', 'The booking reference')] },
    record_checks: ['finance.statement_reconciles', 'finance.no_carried_forward', 'finance.currency'],
    group_by: 'document',
  },
]

type Words = Record<string, readonly string[]>

/** Labels before a value, per field and language (`packs/finance/vocabulary.py` LABELS), in declared order. */
export const LABELS: ReadonlyArray<readonly [string, Words]> = [
  ['invoice_number', {
    en: ['Invoice number', 'Invoice No.', 'Invoice no', 'Invoice #'],
    de: ['Rechnungsnummer', 'Rechnungs-Nr.', 'Rechnung Nr.'],
    fr: ['Numéro de facture', 'N° de facture', 'Facture n°'],
    it: ['Numero fattura', 'Numero della fattura', 'Fattura n.', 'N. fattura'],
  }],
  ['invoice_date', {
    en: ['Invoice date', 'Date of invoice'], de: ['Rechnungsdatum'],
    fr: ['Date de facture', 'Date de la facture'], it: ['Data fattura', 'Data della fattura'],
  }],
  ['due_date', {
    en: ['Due date', 'Payment due'], de: ['Fällig am', 'Fälligkeitsdatum', 'Zahlbar bis'],
    fr: ['Échéance', "Date d'échéance"], it: ['Scadenza', 'Data di scadenza'],
  }],
  ['currency', { en: ['Currency'], de: ['Währung'], fr: ['Monnaie', 'Devise'], it: ['Valuta'] }],
  ['net_amount', {
    en: ['Net amount', 'Subtotal', 'Net total'], de: ['Nettobetrag', 'Zwischensumme', 'Netto'],
    fr: ['Montant HT', 'Total HT', 'Sous-total'], it: ['Imponibile', 'Totale imponibile', 'Subtotale'],
  }],
  ['vat_amount', {
    en: ['VAT', 'Sales tax'], de: ['MwSt.', 'MWST', 'USt.', 'Mehrwertsteuer'], fr: ['TVA'], it: ['IVA'],
  }],
  ['total_amount', {
    en: ['Total due', 'Amount due', 'Grand total', 'Total'],
    de: ['Gesamtbetrag', 'Rechnungsbetrag', 'Endbetrag', 'Total'],
    fr: ['Montant total', 'Total TTC', 'Net à payer', 'Total'],
    it: ['Totale fattura', 'Importo totale', 'Totale'],
  }],
  ['opening_balance', {
    en: ['Opening balance', 'Previous balance'], de: ['Anfangssaldo', 'Saldo alt'],
    fr: ['Solde initial', 'Ancien solde'], it: ['Saldo iniziale', 'Saldo precedente'],
  }],
  ['closing_balance', {
    en: ['Closing balance', 'New balance'], de: ['Endsaldo', 'Saldo neu', 'Schlusssaldo'],
    fr: ['Solde final', 'Nouveau solde'], it: ['Saldo finale', 'Nuovo saldo'],
  }],
  ['period', {
    en: ['Statement period', 'Period'], de: ['Auszugszeitraum', 'Zeitraum'], fr: ['Période'], it: ['Periodo'],
  }],
  ['amount', { en: ['Amount'], de: ['Betrag'], fr: ['Montant'], it: ['Importo'] }],
]

/** Labels in front of a VAT number: they stop a value but give none (`VAT_LABELS`). */
export const VAT_LABELS: Words = {
  en: ['VAT number', 'VAT No.', 'VAT ID', 'VAT reg. no.'],
  de: ['USt-IdNr.', 'UID', 'MWST-Nr.', 'MwSt-Nr.'],
  fr: ['N° TVA', 'Numéro TVA', 'TVA intracommunautaire'],
  it: ['Partita IVA', 'P. IVA', 'P.IVA'],
}

/** `words_for`: the words of a language (`de-CH` counts as `de`), longest first; all languages when None. */
export function wordsFor(table: Words, language: string | null): string[] {
  const primary = language ? (language.replace(/_/g, '-').split('-')[0] ?? '').toLowerCase() : null
  let chosen = Object.entries(table).filter(([lang]) => primary === null || lang === primary).flatMap(([, w]) => w)
  if (!chosen.length && primary !== null) chosen = Object.values(table).flatMap((w) => [...w])
  return [...new Set(chosen)].sort((a, b) => [...b].length - [...a].length)
}

/** The fields the finance finders of the Python pack propose (`finders_*.py`), ported or not. */
export const PACK_FINDER_FIELDS: ReadonlySet<string> = new Set([
  'iban', 'reference', 'supplier_vat_id', 'company_id', 'invoice_number', 'invoice_date', 'due_date', 'currency',
  'net_amount', 'vat_amount', 'vat_rate', 'total_amount', 'opening_balance', 'closing_balance', 'period_start',
  'period_end', 'amount', 'transactions', 'line_items', 'document_type', 'issuing_state', 'document_number',
  'surname', 'given_names', 'nationality', 'date_of_birth', 'sex', 'date_of_expiry', 'personal_number',
  'mrz_line1', 'mrz_line2', 'mrz_line3',
])
