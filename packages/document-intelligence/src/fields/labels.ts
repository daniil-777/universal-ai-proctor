/** Training vocabulary for form header recognition. Values and test documents are never training inputs. */
export const fieldExamples = {
  identifier: ['ID', 'Record ID', 'Lot number', 'Batch code', 'Serial number', 'Asset ID', 'Reference number', 'Chargennummer', 'Numéro de lot'],
  operator: ['Operator', 'Inspector', 'Recorded by', 'Prepared by', 'Operator name', 'Verified by', 'Prüfer', 'Opérateur'],
  date: ['Date', 'Inspection date', 'Recorded on', 'Completion date', 'Datum', 'Date de contrôle'],
  duration: ['Duration', 'Hold time', 'Cycle time', 'Time required', 'Dwell time', 'Dauer', 'Durée'],
  quantity: ['Quantity', 'Count', 'Mass', 'Weight', 'Volume', 'Number of units', 'Menge', 'Quantité'],
  stage: ['Stage', 'Step', 'Phase', 'Stage name', 'Task', 'Schritt', 'Étape'],
  objective: ['Objective', 'Goal', 'Purpose', 'Target outcome', 'Ziel', 'Objectif'],
  tool: ['Tools', 'Equipment', 'Instrument', 'Materials', 'Tool required', 'Werkzeug', 'Outils'],
  action: ['Action', 'Actions', 'Instruction', 'Activity', 'Operation', 'Handlung', 'Opération'],
  prerequisite: ['Prerequisite', 'Precondition', 'Depends on', 'Required stage', 'Voraussetzung', 'Prérequis'],
  criterion: ['Acceptance criterion', 'Acceptance criteria', 'Pass condition', 'Success criterion', 'Tolerance', 'Akzeptanzkriterium', 'Critère de réussite'],
} as const;
export type FieldKind = keyof typeof fieldExamples;
export type FieldLabel = {kind:FieldKind; method:'dictionary'|'naive-bayes'};

export function normalizeLabel(text:string) {
  return text.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}
function features(label:string) {
  const tokens = new Set<string>();
  for (const word of normalizeLabel(label).split(' ')) {
    tokens.add('word=' + word);
    const padded = '^' + word + '$';
    for (let i=0; i+2<padded.length; i++) tokens.add(padded.slice(i,i+3));
  }
  return tokens;
}
type Examples = Record<FieldKind,readonly string[]>;

/** Multinomial naive Bayes over word and character features. Coverage and the top-two
 * log-likelihood margin gate open-set labels. Returned matches are categories, not probabilities. */
export function trainFieldClassifier(examples:Examples=fieldExamples) {
  const dictionary = new Map<string,FieldKind>(), vocabulary = new Set<string>();
  const classes = Object.entries(examples).map(([name,labels])=>{
    const counts = new Map<string,number>();
    let total=0;
    for (const label of labels) {
      dictionary.set(normalizeLabel(label), name as FieldKind);
      for (const term of features(label)) {
        counts.set(term,(counts.get(term) || 0)+1); vocabulary.add(term); total++;
      }
    }
    return {kind:name as FieldKind, counts, total};
  });
  return (label:string, mode:'dictionary'|'statistical'|'hybrid'='hybrid'):FieldLabel|undefined=>{
    const normalized=normalizeLabel(label);
    if (normalized.length<2 || normalized.length>54 || normalized.split(' ').length>6 || /\d/u.test(normalized)) return;
    const exact=dictionary.get(normalized);
    if (mode!=='statistical' && exact) return {kind:exact,method:'dictionary'};
    if (mode==='dictionary') return;
    const terms=[...features(normalized)];
    const known=terms.filter(term=>vocabulary.has(term));
    if (known.length < 4 || known.length/terms.length < .55) return;
    const scores=classes.map(c=>{
      const denom=c.total+vocabulary.size*.35;
      const score=known.reduce((sum,term)=>sum+Math.log(((c.counts.get(term)||0)+.35)/denom),0);
      return {kind:c.kind,score,support:known.filter(term=>c.counts.has(term)).length/terms.length};
    }).sort((a,b)=>b.score-a.score);
    if (scores[0].support>=.53 && scores[0].score-scores[1].score>=3.5) return {kind:scores[0].kind,method:'naive-bayes'};
  };
}
export const classifyFieldLabel = trainFieldClassifier();
