import { checkSignal, READER_LIMITS, SourceBuilder } from './types.ts';
import { tableDialect } from '../workflow/delimiter.js';
import { markdownCells } from '../workflow/tables.js';

/** Preserve multibyte BOMs and refuse binary content renamed to .txt. */
export function decodeText(data: Uint8Array, result: SourceBuilder) {
  if (data.length > READER_LIMITS.textBytes)
    throw new Error('Split this text file into sections below 2 MiB each.');
  if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder('utf-16le').decode(data);
  if (data[0] === 0xfe && data[1] === 0xff) return new TextDecoder('utf-16be').decode(data);
  if (data.subarray(0, 8192).some((byte) => byte === 0))
    throw new Error('This file contains binary data. Export it as UTF-8 text or PDF.');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    result.warn('The file uses a legacy text encoding. Check accented characters.');
    return new TextDecoder('windows-1252').decode(data);
  }
}

/** RFC 4180 quoting also permits real line breaks inside a cell. */
export function* delimitedRows(text: string, delimiter: string) {
  let row: string[] = [],
    field = '',
    quoted = false, closed = false;
  const recordField = () => {
    if (row.length >= 256) throw new Error('Split tables into groups of at most 256 columns.');
    row.push(field);
    field = '';
    closed = false;
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') {
      if (quoted && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (quoted) { quoted = false; closed = true; }
      else if (!field && !closed) quoted = true;
      else field += char;
    } else if (!quoted && char === delimiter) {
      recordField();
    } else if (!quoted && (char === '\n' || char === '\r')) {
      if (char === '\r' && text[i + 1] === '\n') i++;
      recordField();
      yield row;
      row = [];
    } else if (closed && char.trim()) throw new Error('A quoted table cell has unexpected trailing text.');
    else if (!closed) field += char;
  }
  if (quoted) throw new Error('A quoted table cell is unfinished. Check the CSV or TSV export.');
  if (field.length || row.length) {
    recordField();
    yield row;
  }
}

export function readText(bytes: Uint8Array, extension: string, result: SourceBuilder, signal?: AbortSignal) {
  const text = decodeText(bytes, result);
  if (['.csv', '.tsv'].includes(extension)) {
    const { delimiter, offset } = tableDialect(text, extension === '.tsv');
    for (const row of delimitedRows(text.slice(offset), delimiter)) {
      checkSignal(signal);
      result.native(1, row.join('\t'), 'table', row);
      if (result.full) {
        result.warn('The text limit was reached. Later rows need review.');
        break;
      }
    }
    return;
  }
  const pages = text.split('\f');
  result.setPages(pages.length);
  for (const [index, page] of pages.slice(0, READER_LIMITS.pages).entries()) {
    for (const line of page.split(/\r\n?|\n/u)) {
      checkSignal(signal);
      if (/^\s*\|.*\|\s*$/.test(line)) {
        const cells: string[] = markdownCells(line);
        if (!cells.every((cell) => /^:?-+:?$/.test(cell)))
          result.native(index + 1, cells.join('\t'), 'table', cells);
      } else result.native(index + 1, line);
      if (result.full) {
        result.warn('The text limit was reached. Later content needs review.');
        return;
      }
    }
  }
}
