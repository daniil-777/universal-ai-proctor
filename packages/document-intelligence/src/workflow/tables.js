import { fieldName } from "./language.js";

/** Parse delimited records while keeping the exact physical lines that support each row.
 * Properly quoted fields can span blocks/lines. Incomplete quotes never produce a row. */
export function* delimitedRecords(lines, separator, report) {
  let fields = [], value = "", quoted = false, closed = false, witnesses = [];
  for (const item of lines) {
    const raw = item.raw;
    witnesses.push(item.cite);
    for (let offset = 0; offset < raw.length; offset++) {
      const character = raw[offset];
      if (quoted) {
        if (character !== '"') value += character;
        else if (raw[offset + 1] === '"') { value += '"'; offset++; }
        else { quoted = false; closed = true; }
      } else if (character === separator) {
        fields.push(value.trim()); value = ""; closed = false;
      } else if (character === '"' && !value.trim() && !closed) {
        value = ""; quoted = true;
      } else if (closed && character.trim()) {
        report("malformed-table", "A quoted cell has unexpected trailing text. Review the table at its source.", [item.cite]);
        return;
      } else value += character;
    }
    if (quoted) { value += "\n"; continue; }
    fields.push(value.trim());
    if (fields.some(Boolean)) yield { cells: fields, citations: witnesses };
    fields = []; value = ""; witnesses = []; closed = false;
  }
  if (quoted) report("malformed-table", "An unfinished quoted cell prevents reading the end of this table.", witnesses.slice(0, 2));
}
export function tableKeys(cells) {
  const keys = cells.map(fieldName);
  return keys.includes("step") || keys.includes("actions") ? keys : undefined;
}
export function markdownCells(text) {
  let row = text.trim();
  if (row.startsWith("|")) row = row.slice(1);
  if (row.endsWith("|")) row = row.slice(0, -1);
  return row.split(/(?<!\\)\|/u).map((cell) => cell.replace(/\\\|/gu, "|").trim());
}
