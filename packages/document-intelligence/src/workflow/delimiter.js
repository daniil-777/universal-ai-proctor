/** Pick a table dialect from at most 64 KiB and 12 nonempty logical records.
 * Count punctuation outside quoted fields. Weight the header and consistency
 * across rows so decimal commas do not overwhelm a semicolon-delimited header. */
export function tableDialect(text, tsv = false) {
  if (tsv) return { delimiter: "\t", offset: 0 };
  const directive = /^(?:[ \t]*\r?\n)*sep=([,;\t])(?:\r\n|\n|\r)/iu.exec(text.slice(0, 65536));
  if (directive) return { delimiter: directive[1], offset: directive[0].length };
  const sample = text.slice(0, 65536), rows = [];
  let counts = [0, 0], quoted = false, atStart = true, nonempty = false;
  const record = () => {
    if (nonempty) rows.push(counts);
    counts = [0, 0]; nonempty = false; atStart = true;
  };
  for (let i = 0; i < sample.length && rows.length < 12; i++) {
    const ch = sample[i];
    if (ch === '"' && (quoted || atStart)) {
      if (quoted && sample[i + 1] === '"') i++;
      else quoted = !quoted;
      atStart = false; nonempty = true;
    } else if (!quoted && (ch === '\r' || ch === '\n')) record();
    else if (!quoted && (ch === ',' || ch === ';')) {
      counts[ch === ',' ? 0 : 1]++; atStart = true; nonempty = true;
    } else {
      atStart = false;
      if (ch.trim()) nonempty = true;
    }
  }
  if (sample.length === text.length && !quoted && rows.length < 12) record();
  if (!rows.length) return { delimiter: ',', offset: 0 };
  const score = (i) => {
    const header = rows[0][i];
    if (!header) return 0;
    return 1 + rows.filter(row => row[i] === header).length / rows.length;
  };
  return { delimiter: score(1) > score(0) ? ';' : ',', offset: 0 };
}
