/** A small, disclosed challenge set. Mixed layouts and exact values are tested separately.
 * Run with Node 24. No user documents, labels from evaluation, or network are used to fit the classifier. */
import {performance} from 'node:perf_hooks';
import {classifyFieldLabel} from '../src/fields/labels.ts';
const cases = {
  identifier:['Lot number','Batch codes','Asset identifier','Serial no.','Reference numbers','Chargennummer'],
  operator:['Operator','Verified by','Operators name','Inspector name','Prepared by whom','Inspection agent'],
  date:['Date','Completion date','Inspection dates','Date recorded','Datum','Closed on'],
  duration:['Dwell time','Cycle times','Hold duration','Required duration','Dauerr','Waiting period'],
  quantity:['Volume','Quantities','Weight reading','Unit count','Menge','Weighed amount'],
  stage:['Step','Stage names','Process phase','Étape','Schritt','Milestone'],
  objective:['Goal','Objective','Target outcomes','Process purpose','Ziel','Intended result'],
  tool:['Tool required','Equipment list','Materials used','Outils','Instrument type','Utensil'],
  action:['Actions','Instructions','Operation performed','Activity name','Handlung','What to do'],
  prerequisite:['Prerequisite','Prerequisites','Preconditions','Prior stage required','Prérequis','Before starting'],
  criterion:['Tolerance','Acceptance criteria','Acceptance limit','Success criteria','Pass conditions','Within limits'],
  unknown:['Colour','Country','Portrait','About the author','Weather','Street address','Business hours','Documentary film','Operators union newsletter','School calendar','Open volume mixer','Ordinary remarks','Holdings account','Time zone','Source language','Background','Ticket price','Opening hours','Next holiday','Return address','Note','Quantity theory of money'],
};
const examples=Object.entries(cases).flatMap(([kind,labels])=>labels.map(label=>({label,kind:kind==='unknown'?null:kind})));
const methods={englishExact:label=>({ID:'identifier',Operator:'operator',Date:'date',Duration:'duration',Quantity:'quantity',Step:'stage',Goal:'objective',Tools:'tool',Action:'action',Prerequisite:'prerequisite',Tolerance:'criterion'})[label],
  ...Object.fromEntries(['dictionary','statistical','hybrid'].map(mode=>[mode,label=>classifyFieldLabel(label,mode)?.kind]))};
const results={};
for (const [name,predict] of Object.entries(methods)) {
  const errors=[]; let correct=0,wrong=0,missed=0,rejected=0;
  const start=performance.now();
  for (const {label,kind} of examples) {
    const result=predict(label) || null;
    if (result===kind) {if(kind) correct++;else rejected++;}
    else {if (result) wrong++;else missed++; errors.push({label,expected:kind,predicted:result});}
  }
  const elapsedMs=performance.now()-start;
  const positive=examples.filter(e=>e.kind).length;
  results[name]={correct,wrong,missed,rejected,precision:correct/(correct+wrong),recall:correct/positive,elapsedMs:+elapsedMs.toFixed(2),errors};
}
console.log(JSON.stringify({design:'Purpose-built English, German and French form headers, morphological variants and open-set negatives; includes known aliases and unseen phrasings.',count:examples.length,positive:examples.filter(e=>e.kind).length,results},null,2));
