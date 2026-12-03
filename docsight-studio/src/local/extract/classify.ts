/**
 * Classification by cheap cues (`core/packs_cues.py` `match_cues`, `core/packs_catalogue.py` `classify` and
 * `stages/extract.py` `classify`): every keyword found and every layout cue that holds counts one; the types are
 * ranked by that count, then by id, and a type the task names is preferred.
 *
 * Python ranks the document types of every installed pack, so the plans and chemistry types are here with their
 * cues (verbatim from their packs) although the browser build has no finders for them. Payload selectors are not:
 * the browser reads no payloads, so no type is ever settled by one.
 */
import type { Document, Element, TaskSpec } from '@/api/types'

import { documentText, onPage, textOf } from './document'
import { DOC_TYPES, type LayoutCue } from './finance'
import { WORD, WS, casefold, collapseSpaces, escapeRe, strip } from './py'

/** A document type as the classifier sees it: its keywords per language and its layout cues. */
export interface CueType {
  id: string
  keywords: Readonly<Record<string, readonly string[]>>
  layout: readonly LayoutCue[]
}

const MM_PER_POINT = 25.4 / 72
const CUE_PAGES = 3 // PackConfig.cue_pages
const CUE_CHARS = 20_000 // PackConfig.cue_chars

const A3: LayoutCue = { description: 'a sheet of A3 or larger', element: null, pattern: null, minLongSideMm: 415 }
const TITLE_BLOCK: LayoutCue = {
  description: 'title-block labels at the bottom right', element: null,
  pattern: new RegExp(`(?<!${WORD})(?:drawing no|dwg\\.? no|scale|massstab|maßstab|plan-nr|échelle|echelle|scala|` +
    `tavola)(?!${WORD})`, 'iu'),
  region: { x0: 0.5, y0: 0.6, x1: 1.0, y1: 1.0 },
}
const RATIO: LayoutCue = {
  description: 'a scale written as a ratio', element: null,
  pattern: new RegExp(`(?<!${WORD})1${WS}?:${WS}?(?:5|10|20|25|50|100|200|500|1000)(?!${WORD})`, 'u'),
}

/** The document types of the plans and chemistry packs, sorted by id (only their cues). */
const OTHER_TYPES: readonly CueType[] = [
  { id: 'chemistry.analytical_printout', keywords: { en: ['NMR', 'HPLC', 'LC-MS', 'chromatogram', 'retention time', 'MHz', 'm/z'], de: ['Chromatogramm', 'Retentionszeit'], fr: ['chromatogramme', 'temps de rétention'], it: ['cromatogramma', 'tempo di ritenzione'] },
    layout: [{ description: 'a spectrum or chromatogram', element: 'figure:chart', pattern: null }] },
  { id: 'chemistry.certificate_of_analysis', keywords: { en: ['certificate of analysis', 'CoA', 'batch', 'specification'], de: ['Analysenzertifikat', 'Prüfzertifikat', 'Charge', 'Spezifikation'], fr: ['certificat d\'analyse', 'lot', 'spécification'], it: ['certificato di analisi', 'lotto', 'specifica'] },
    layout: [] },
  { id: 'chemistry.inventory', keywords: { en: ['inventory', 'stock', 'container', 'location'], de: ['Inventar', 'Bestand', 'Gebinde', 'Lagerort'], fr: ['inventaire', 'stock', 'emplacement'], it: ['inventario', 'giacenza', 'ubicazione'] },
    layout: [{ description: 'a table with CAS numbers', element: 'table',
      pattern: new RegExp(`(?<!${WORD})[0-9]{2,7}-[0-9]{2}-[0-9](?!${WORD})`, 'u') }] },
  { id: 'chemistry.lab_notebook_page', keywords: { en: ['laboratory notebook', 'lab notebook', 'notebook', 'witnessed', 'experiment'], de: ['Laborjournal', 'Laborbuch', 'Versuch', 'Versuchsnummer', 'gegengezeichnet'], fr: ['cahier de laboratoire', 'expérience', 'témoin'], it: ['quaderno di laboratorio', 'esperimento', 'testimone'] },
    layout: [{ description: 'a reagent table with mmol or equivalents', element: 'table',
      pattern: new RegExp(`(?<!${WORD})(?:mmol|equiv\\.?|eq\\.|äq\\.|éq\\.)(?![A-Za-z])`, 'iu') }] },
  { id: 'chemistry.protocol', keywords: { en: ['procedure', 'protocol', 'experimental', 'general procedure', 'materials'], de: ['Arbeitsvorschrift', 'Versuchsvorschrift', 'Durchführung', 'Materialien'], fr: ['mode opératoire', 'protocole', 'partie expérimentale'], it: ['procedura', 'protocollo', 'parte sperimentale'] },
    layout: [{ description: 'amounts in parentheses in running text', element: 'text',
      pattern: new RegExp(`\\(${WS}*[0-9.,]+${WS}*(?:mg|g|mL|µL|uL)${WS}*,${WS}*[0-9.,]+${WS}*mmol`, 'u') }] },
  { id: 'chemistry.reaction_scheme', keywords: { en: ['scheme'], de: ['Schema'], fr: ['schéma'], it: ['schema'] },
    layout: [{ description: 'a reaction figure', element: 'figure:reaction', pattern: null },
      { description: 'a structure drawing', element: 'figure:molecule', pattern: null }] },
  { id: 'chemistry.safety_data_sheet', keywords: { en: ['safety data sheet', 'hazard statements', 'SDS'], de: ['Sicherheitsdatenblatt', 'Gefahrenhinweise'], fr: ['fiche de données de sécurité', 'mentions de danger'], it: ['scheda di dati di sicurezza', 'indicazioni di pericolo'] },
    layout: [] },
  { id: 'chemistry.screening_table', keywords: { en: ['screening', 'optimization', 'optimisation', 'entry', 'conditions'], de: ['Optimierung', 'Eintrag', 'Bedingungen'], fr: ['optimisation', 'criblage', 'entrée', 'conditions'], it: ['ottimizzazione', 'screening', 'condizioni'] },
    // Python `$` without MULTILINE: the end, or before a newline that ends the text.
    layout: [{ description: 'a table whose first column is the entry', element: 'table',
      pattern: /^(?:entry|eintrag|entrée|prova|voce)(?=\n?(?![\s\S]))/iu }] },
  { id: 'plans.budget', keywords: { en: ['budget', 'cost plan', 'cost estimate'], de: ['Kostenvoranschlag', 'Kostenplan', 'Budget'], fr: ['budget', 'devis estimatif', 'plan des coûts'], it: ['preventivo', 'budget'] },
    layout: [] },
  { id: 'plans.diagram', keywords: { en: ['P&ID', 'piping', 'wiring diagram', 'schematic', 'valve', 'pump'], de: ['Schaltplan', 'Rohrleitung', 'Stromlaufplan', 'Ventil'], fr: ['schéma', 'tuyauterie', 'câblage', 'vanne'], it: ['schema elettrico', 'tubazioni', 'valvola'] },
    layout: [A3, TITLE_BLOCK] },
  { id: 'plans.drawing', keywords: { en: ['drawing no', 'section', 'elevation', 'detail', 'tolerance'], de: ['Schnitt', 'Ansicht', 'Detail', 'Massstab'], fr: ['coupe', 'élévation', 'échelle'], it: ['sezione', 'prospetto', 'dettaglio', 'scala'] },
    layout: [A3, TITLE_BLOCK, RATIO] },
  { id: 'plans.floor_plan', keywords: { en: ['floor plan', 'ground floor', 'first floor', 'floor area', 'room'], de: ['Grundriss', 'Erdgeschoss', 'Obergeschoss', 'Wohnfläche', 'Nutzfläche'], fr: ['plan d\'étage', 'rez-de-chaussée', 'surface habitable', 'étage'], it: ['pianta', 'piano terra', 'superficie utile'], '*': ['m²'] },
    layout: [A3, TITLE_BLOCK, RATIO] },
  { id: 'plans.schedule', keywords: { en: ['schedule', 'Gantt', 'task', 'milestone', 'duration', 'predecessors'], de: ['Terminplan', 'Bauzeitenplan', 'Vorgang', 'Meilenstein', 'Dauer', 'Vorgänger'], fr: ['planning', 'tâche', 'jalon', 'durée', 'prédécesseurs'], it: ['cronoprogramma', 'attività', 'durata', 'predecessori'] },
    layout: [{ description: 'a task table with start and end columns', element: 'table',
      pattern: new RegExp(`(?<!${WORD})(?:start|anfang|beginn|début|inizio)(?!${WORD})[\\s\\S]*(?<!${WORD})` +
        `(?:end|finish|ende|fin|fine)(?!${WORD})`, 'iu') }] },
  { id: 'plans.site_plan', keywords: { en: ['site plan', 'plot', 'boundary', 'north'], de: ['Situationsplan', 'Lageplan', 'Parzelle'], fr: ['plan de situation', 'parcelle', 'limite'], it: ['planimetria', 'lotto', 'confine'] },
    layout: [A3, TITLE_BLOCK, RATIO] },
]

/** Every document type of the installed packs (finance, plans, chemistry), as the catalogue lists them by id. */
export const CUE_TYPES: readonly CueType[] = [...DOC_TYPES, ...OTHER_TYPES].sort((a, b) => (a.id < b.id ? -1 : 1))

/** `fold` of the cues: NFKC, case-folded, whitespace runs as one space, stripped. */
function fold(text: string): string {
  return strip(collapseSpaces(casefold(text.normalize('NFKC'))))
}

/** `keywords_found`: the keywords of a type in the text, in the order the type declares them. */
export function keywordsFound(spec: CueType, text: string, language: string | null): string[] {
  const primary = language ? casefold(language.replace(/_/g, '-').split('-')[0] ?? '') : null
  const folded = fold(text)
  const found: string[] = []
  for (const [key, words] of Object.entries(spec.keywords)) {
    if (primary !== null && key !== primary && key !== '*') continue
    for (const word of words) {
      if (found.includes(word)) continue
      if (new RegExp(`(?<!${WORD})${escapeRe(fold(word))}(?!${WORD})`, 'u').test(folded)) found.push(word)
    }
  }
  return found
}

function elementText(element: Element): string {
  return element.kind === 'table' ? element.cells.map((cell) => cell.text).join('\n') : textOf(element)
}

function kindMatches(element: Element, wanted: string): boolean {
  const [kind, figure = ''] = wanted.split(/:(.*)/s)
  return element.kind === kind && (!figure || (element.kind === 'figure' && element.figure_type === figure))
}

/** `layout_holds`: the cue holds on one of the first pages of the document. */
export function layoutHolds(cue: LayoutCue, document: Document, pages = CUE_PAGES): boolean {
  for (const page of document.pages.slice(0, pages)) {
    const longSide = Math.max(page.width_pt, page.height_pt) * MM_PER_POINT
    if (cue.minLongSideMm !== undefined && cue.minLongSideMm !== null && longSide < cue.minLongSideMm) continue
    if (cue.element === null && cue.pattern === null) return true
    for (const element of onPage(document, page.index)) {
      if (cue.element !== null && !kindMatches(element, cue.element)) continue
      if (cue.region) {
        const cx = (element.bbox.x0 + element.bbox.x1) / 2
        const cy = (element.bbox.y0 + element.bbox.y1) / 2
        if (!(cue.region.x0 <= cx && cx <= cue.region.x1 && cue.region.y0 <= cy && cy <= cue.region.y1)) continue
      }
      if (cue.pattern === null || cue.pattern.test(elementText(element))) return true
    }
  }
  return false
}

/** `CueMatch`: which cues of one type hold for a document. */
export interface CueMatch {
  doc_type: string
  keywords: string[]
  layout: string[]
}

/** `PackCatalogue.classify`: the types with at least one cue that holds, by score, then by id. */
export function matchTypes(document: Document, language: string | null): CueMatch[] {
  const text = documentText(document, CUE_PAGES, CUE_CHARS)
  const matches = CUE_TYPES.map((spec) => ({
    doc_type: spec.id,
    keywords: keywordsFound(spec, text, language),
    layout: spec.layout.filter((cue) => layoutHolds(cue, document)).map((cue) => cue.description),
  }))
  const score = (m: CueMatch): number => m.keywords.length + m.layout.length
  return matches.filter((m) => score(m) > 0)
    .sort((a, b) => score(b) - score(a) || (a.doc_type < b.doc_type ? -1 : a.doc_type > b.doc_type ? 1 : 0))
}

/** `stages/extract.py` `classify`: the assembled type, else the best match, preferring the types the task names. */
export function classifyDocument(document: Document, task: TaskSpec): string | null {
  if (document.doc_type) return document.doc_type
  const language = document.languages[0] ?? null
  const matches = matchTypes(document, language).map((m) => m.doc_type)
  const preferred = matches.filter((t) => task.doc_types.includes(t))
  return (preferred.length ? preferred : matches)[0] ?? null
}
