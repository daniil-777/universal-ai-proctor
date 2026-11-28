import { readFile } from 'node:fs/promises';
import { findActionPassages, readFigure, suggestFrameStage } from '../../src/nativeReader.ts';
import { processDocuments } from '../../src/index.ts';

const file = new URL('work-instruction.md', import.meta.url);
const image = 'data:image/png;base64,' + (await readFile(new URL('station-card.png', import.meta.url))).toString('base64');
const {guide} = await processDocuments([new File([await readFile(file)], 'work-instruction.md')]);
const source = {blocks:[{page:1, id:'b1', text:'The desk opens at seven. Before a carton leaves the bench, the operator scans its blue barcode.'}]};
for (const [task, work] of [
  ['Action passage', () => findActionPassages(source,1)],
  ['Figure description', () => readFigure(image)],
  ['Video stage candidate', () => suggestFrameStage(guide.graph,image)],
]) {
  const start = performance.now();
  const result = await work();
  console.log(JSON.stringify({task, milliseconds:Math.round(performance.now()-start), result}));
}
