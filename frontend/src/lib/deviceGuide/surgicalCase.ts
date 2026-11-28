import brief from '@/assets/surgical-case/operative-teaching-brief.pdf?url&no-inline';
import scan from '@/assets/surgical-case/theatre-observation-scan.jpg?url&no-inline';
import handover from '@/assets/surgical-case/specimen-handover.pdf?url&no-inline';
import sums from '@/assets/surgical-case/checksums.json';

export const surgicalFiles = [
  {
    kind: 'brief',
    name: 'operative-teaching-brief.pdf',
    title: 'Operative teaching brief',
    description: 'Illustrated PDF · 2 pages',
    mime: 'application/pdf',
    url: brief,
  },
  {
    kind: 'scan',
    name: 'theatre-observation-scan.jpg',
    title: 'Theatre observation card',
    description: 'Scanned JPEG · 1 page',
    mime: 'image/jpeg',
    url: scan,
  },
  {
    kind: 'form',
    name: 'specimen-handover.pdf',
    title: 'Specimen and handover',
    description: 'Completed PDF form · 1 page',
    mime: 'application/pdf',
    url: handover,
  },
] as const;

export const surgicalSourceId = (file: (typeof surgicalFiles)[number]) => sums[file.name];

/** Keep downloads and the built-in example on the same immutable, same-origin source bytes. */
export async function loadSurgicalFile(file: (typeof surgicalFiles)[number], signal: AbortSignal) {
  const response = await fetch(file.url, { signal, mode: 'same-origin', redirect: 'error' });
  if (!response.ok)
    throw new Error('Could not load ' + file.title + '. Try again or upload the downloaded documents.');
  const bytes = await response.arrayBuffer();
  if (globalThis.crypto?.subtle) {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const hex = Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('');
    if (hex !== surgicalSourceId(file))
      throw new Error(file.title + ' could not be verified. Reload the page and try again.');
  }
  return new File([bytes], file.name, { type: file.mime });
}
