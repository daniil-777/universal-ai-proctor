import instruction from '../../../../packages/document-intelligence/examples/label-station/work-instruction.md?raw';
import record from '../../../../packages/document-intelligence/examples/label-station/packing-record.csv?raw';
import recordingUrl from '../../../../packages/document-intelligence/examples/label-station/stations.webm?url';

/** Read the bundled example through the same File-based workflow used by the picker. */
export async function loadPackingExample() {
  const response = await fetch(recordingUrl, {redirect: 'error'});
  if (!response.ok) throw new Error('The bundled example recording could not be opened.');
  return {
    sources: [
      new File([instruction], 'work-instruction.md', {type: 'text/markdown'}),
      new File([record], 'packing-record.csv', {type: 'text/csv'}),
    ],
    video: new File([await response.blob()], 'stations.webm', {type: 'video/webm'}),
  };
}
