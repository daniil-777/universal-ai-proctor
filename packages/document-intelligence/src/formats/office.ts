import { DOMParser, type Element as XmlElement } from '@xmldom/xmldom';
import { unzipSync } from 'fflate';
import { checkSignal, READER_LIMITS, type ExtractOptions, SourceBuilder } from './types.ts';

type Parts = Record<string, Uint8Array>;
type EmbeddedReader = (bytes: Uint8Array, name: string, page: number) => Promise<void>;
const imagePart = /\.(?:png|jpe?g|webp|bmp|gif|tiff?)$/i;

/** Inflate only document parts and local raster media. Bound central-directory claims before each allocation. */
function unpack(bytes: Uint8Array) {
  let count = 0,
    total = 0;
  return unzipSync(bytes, {
    filter(info) {
      if (++count > READER_LIMITS.archiveEntries)
        throw new Error('This document has too many archive members.');
      const name = info.name;
      if (/^(?:\/|\\)|(?:^|\/)\.\.(?:\/|$)|\\/u.test(name))
        throw new Error('This document contains an invalid internal path.');
      if (!(name === 'content.xml' || /^(?:word|ppt|xl|Pictures)\/.+/u.test(name))) return false;
      if (!(name.endsWith('.xml') || name.endsWith('.rels') || imagePart.test(name))) return false;
      total += info.originalSize;
      const max = imagePart.test(name) ? READER_LIMITS.bytes : READER_LIMITS.xmlBytes;
      if (info.originalSize > max || total > READER_LIMITS.archiveBytes)
        throw new Error('This office document exceeds the expanded document limit. Split it into sections.');
      return true;
    },
  });
}

function xml(parts: Parts, path: string): XmlElement | undefined {
  const bytes = parts[path];
  if (!bytes) return;
  const source = new TextDecoder().decode(bytes);
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/iu.test(source))
    throw new Error('XML document type and entity declarations are unsupported.');
  const doc = new DOMParser({
    onError(level) {
      if (level !== 'warning') throw new Error('Invalid office XML in ' + path);
    },
  }).parseFromString(source, 'application/xml');
  return doc.documentElement || undefined;
}

function* elements(node: XmlElement, depth = 0): Generator<XmlElement> {
  if (depth > 100) throw new Error('Office markup exceeds the supported nesting depth.');
  yield node;
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === 1) yield* elements(child as XmlElement, depth + 1);
  }
}
function descendants(node: XmlElement, name: string) {
  return Array.from(node.getElementsByTagNameNS('*', name));
}
function first(node: XmlElement, name: string) {
  return node.getElementsByTagNameNS('*', name).item(0);
}
function attr(node: XmlElement | null | undefined, name: string) {
  if (!node) return '';
  for (const item of Array.from(node.attributes)) if (item.localName === name) return item.value;
  return '';
}
function ancestor(node: XmlElement, ...names: string[]) {
  for (let p = node.parentNode; p?.nodeType === 1; p = p.parentNode)
    if (names.includes((p as XmlElement).localName || '')) return true;
  return false;
}
function runs(node: XmlElement) {
  return descendants(node, 't')
    .map((t) => t.textContent || '')
    .join('');
}
function words(node: XmlElement) {
  return descendants(node, 'p').map(runs).filter(Boolean).join(' ');
}

function odfText(node: XmlElement, depth = 0): string {
  if (depth > 100) throw new Error('OpenDocument text exceeds the nesting limit.');
  let out = '';
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === 3) out += child.nodeValue || '';
    else if (child.nodeType === 1) {
      const el = child as XmlElement;
      if (el.localName === 's') out += ' '.repeat(Math.max(1, Math.min(256, Number(attr(el, 'c')) || 1)));
      else if (el.localName === 'tab') out += '\t';
      else if (el.localName === 'line-break') out += '\n';
      else if (!['frame', 'annotation', 'image'].includes(el.localName || '')) out += odfText(el, depth + 1);
    }
  }
  return out;
}

/** Resolve OPC targets in the package namespace. Links never leave the archive. */
function targetPath(source: string, target: string) {
  if (!target || /^(?:[a-z][a-z0-9+.-]*:|\/\/)|\\/iu.test(target)) return;
  let decoded: string;
  try {
    decoded = decodeURIComponent(target);
  } catch {
    return;
  }
  const segs = target.startsWith('/') ? [] : source.split('/').slice(0, -1);
  for (const part of decoded.split('/')) {
    if (part === '..') {
      if (!segs.length) return;
      segs.pop();
    } else if (part !== '.' && part) segs.push(part);
  }
  return segs.join('/');
}
function relationships(parts: Parts, path: string) {
  const name = path.split('/').pop()!;
  const rels = xml(parts, path.slice(0, -name.length) + '_rels/' + name + '.rels');
  const map = new Map<string, string>();
  if (rels)
    for (const rel of descendants(rels, 'Relationship')) {
      if (attr(rel, 'TargetMode').toLowerCase() === 'external') continue;
      const target = targetPath(path, attr(rel, 'Target'));
      if (target) map.set(attr(rel, 'Id'), target);
    }
  return map;
}
function relId(node: XmlElement) {
  return (
    Array.from(node.attributes).find(
      (a) => a.localName === 'id' && a.namespaceURI?.endsWith('/relationships'),
    )?.value || ''
  );
}

/** Replay explicit decimal list counters from numbering.xml, including instance start overrides. */
function wordNumbering(parts: Parts) {
  const root = xml(parts, 'word/numbering.xml');
  const counters = new Map<string, number[]>(),
    formats = new Map<string, { start: number; decimal: boolean; text: string }[]>();
  if (root) {
    const abstracts = new Map(descendants(root, 'abstractNum').map((el) => [attr(el, 'abstractNumId'), el]));
    for (const num of descendants(root, 'num')) {
      const template = abstracts.get(attr(first(num, 'abstractNumId'), 'val'));
      if (!template) continue;
      const levels: { start: number; decimal: boolean; text: string }[] = [];
      for (const level of descendants(template, 'lvl')) {
        const i = Number(attr(level, 'ilvl'));
        if (i < 0 || i > 8 || !Number.isInteger(i)) continue;
        levels[i] = {
          start: Number(attr(first(level, 'start'), 'val') || 1),
          decimal: attr(first(level, 'numFmt'), 'val') === 'decimal',
          text: attr(first(level, 'lvlText'), 'val'),
        };
      }
      for (const change of descendants(num, 'lvlOverride')) {
        const i = Number(attr(change, 'ilvl')),
          start = attr(first(change, 'startOverride'), 'val');
        if (levels[i] && start) levels[i] = { ...levels[i], start: Number(start) };
      }
      formats.set(attr(num, 'numId'), levels);
    }
  }
  return (p: XmlElement) => {
    const num = first(p, 'numPr');
    if (!num) return '';
    const id = attr(first(num, 'numId'), 'val'),
      i = Number(attr(first(num, 'ilvl'), 'val') || 0),
      levels = formats.get(id);
    if (!levels?.[i]) return '';
    const sequence = counters.get(id) || [];
    sequence[i] = (sequence[i] ?? levels[i].start - 1) + 1;
    sequence.length = i + 1;
    counters.set(id, sequence);
    if (!levels[i].decimal || !/%[1-9]/.test(levels[i].text)) return '';
    return (
      levels[i].text.replace(/%([1-9])/g, (_, n) =>
        String(sequence[Number(n) - 1] ?? levels[Number(n) - 1]?.start ?? 1),
      ) + ' '
    );
  };
}

function slideConnections(root: XmlElement, result: SourceBuilder, page: number) {
  const labels = new Map<string, string>();
  for (const shape of descendants(root, 'sp')) {
    const label = words(shape).trim();
    if (label) labels.set(attr(first(shape, 'cNvPr'), 'id'), label);
  }
  for (const connector of descendants(root, 'cxnSp')) {
    const from = labels.get(attr(first(connector, 'stCxn'), 'id'));
    const to = labels.get(attr(first(connector, 'endCxn'), 'id'));
    if (!from || !to) continue;
    const head = attr(first(connector, 'headEnd'), 'type'),
      tail = attr(first(connector, 'tailEnd'), 'type');
    // OOXML "head" is at the start of the line; the arrow points toward that endpoint.
    const directed = (style: string) => ['triangle', 'arrow', 'stealth'].includes(style);
    if (directed(head)) result.native(page, to + ' → ' + from, 'diagram');
    if (directed(tail)) result.native(page, from + ' → ' + to, 'diagram');
  }
}

async function wordOrSlide(
  parts: Parts,
  path: string,
  pageStart: number,
  result: SourceBuilder,
  options: ExtractOptions,
  readImage: EmbeddedReader,
) {
  const root = xml(parts, path);
  if (!root) {
    result.warn('A referenced document part is missing.');
    return;
  }
  const isSlide = root.localName === 'sld',
    rels = relationships(parts, path);
  const numbered = isSlide ? () => '' : wordNumbering(parts);
  let page = pageStart;
  if (isSlide) slideConnections(root, result, page);
  for (const el of elements(root)) {
    checkSignal(options.signal);
    if (page > READER_LIMITS.pages || result.full) {
      result.warn('Later content exceeded the reader limit.');
      break;
    }
    if (el.localName === 'p' && !ancestor(el, 'tc', 'del', 'txbxContent')) {
      const style = attr(first(el, 'pStyle'), 'val');
      const kind = /(?:heading|title|überschrift)/iu.test(style)
        ? 'heading'
        : /caption/iu.test(style)
          ? 'caption'
          : first(el, 'numPr') || first(el, 'buChar') || first(el, 'buAutoNum')
            ? 'list'
            : undefined;
      let line = numbered(el);
      const flush = () => {
        result.native(page, line, kind);
        line = '';
      };
      for (const run of elements(el)) {
        if (run.localName === 't' && !ancestor(run, 'del')) line += run.textContent || '';
        if (run.localName === 'tab') line += '\t';
        if (run.localName === 'br' || run.localName === 'lastRenderedPageBreak') {
          flush();
          if (!isSlide && (attr(run, 'type') === 'page' || run.localName === 'lastRenderedPageBreak')) {
            page++;
            result.setPages(page);
          }
        }
      }
      flush();
    } else if (el.localName === 'tr') {
      const cells = descendants(el, 'tc').map(words);
      result.native(page, cells.join('\t'), 'table', cells);
    } else if (el.localName === 'blip') {
      const target = rels.get(attr(el, 'embed'));
      if (target && parts[target]) await readImage(parts[target], target, page);
      else result.warn('An external or missing image was skipped.');
    } else if (el.localName === 'docPr' || el.localName === 'cNvPr') {
      const caption = attr(el, 'descr') || attr(el, 'title');
      if (caption) result.native(page, caption, 'caption');
    } else if (el.localName === 'relIds') {
      const path = rels.get(attr(el, 'dm'));
      const diagram = path && xml(parts, path);
      if (diagram) {
        const labels = new Set(
          descendants(diagram, 'pt')
            .filter((pt) => !['pres', 'doc', 'parTrans', 'sibTrans'].includes(attr(pt, 'type')))
            .map(words)
            .filter(Boolean),
        );
        for (const label of labels) result.native(page, label, 'diagram');
        if (labels.size) result.warn('Check SmartArt connector directions against the original figure.');
      }
    }
  }
}

function worksheetDisplay(parts: Parts, workbook: XmlElement, result: SourceBuilder) {
  const sheet = xml(parts, 'xl/styles.xml');
  const styles = sheet && first(sheet, 'cellXfs');
  const formats = styles ? descendants(styles, 'xf').map((xf) => Number(attr(xf, 'numFmtId') || 0)) : [];
  const custom = new Map(
    (sheet ? descendants(sheet, 'numFmt') : []).map((el) => [
      Number(attr(el, 'numFmtId')),
      attr(el, 'formatCode'),
    ]),
  );
  const date1904 = ['1', 'true'].includes(attr(first(workbook, 'workbookPr'), 'date1904'));
  return (style: string, raw: string) => {
    const value = Number(raw),
      id = formats[Number(style)] || 0;
    if (!raw || !Number.isFinite(value) || [0, 49].includes(id)) return raw;
    if ([1, 2, 3, 4].includes(id)) return value.toFixed(id === 2 || id === 4 ? 2 : 0);
    if ([9, 10].includes(id)) return (value * 100).toFixed(id === 9 ? 0 : 2) + '%';
    const code = custom.get(id) || '';
    // A literal run of zeroes is a minimum integer width, common for lot and asset IDs.
    if (/^0{2,32}$/u.test(code) && Number.isSafeInteger(value))
      return (value < 0 ? '-' : '') + String(Math.abs(value)).padStart(code.length, '0');
    const measurement = /^0(?:\.(0{1,8}))?\s*(%|"[^"]{1,40}")$/.exec(code);
    if (measurement) {
      const unit = measurement[2],
        decimals = measurement[1]?.length || 0;
      return unit === '%'
        ? (value * 100).toFixed(decimals) + '%'
        : value.toFixed(decimals) + ' ' + unit.slice(1, -1);
    }
    if (value >= 0 && value < 2_958_466 && ((id >= 14 && id <= 22) || (id >= 45 && id <= 47))) {
      const totalSeconds = Math.round(value * 86_400);
      const days = id >= 18 ? Math.floor(totalSeconds / 86_400) : Math.floor(value);
      const seconds = totalSeconds % 86_400;
      const hh = Math.floor(seconds / 3600),
        mm = Math.floor(seconds / 60) % 60,
        ss = seconds % 60;
      const pad = (n: number) => String(n).padStart(2, '0');
      const time = pad(id === 46 ? days * 24 + hh : hh) + ':' + pad(mm) + ':' + pad(ss);
      if (id >= 18 && id !== 22) return time;
      const base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 31);
      // Excel retains the fictitious 1900 leap day for compatibility with historic workbooks.
      const date =
        !date1904 && days === 60
          ? '1900-02-29'
          : new Date(base + (days - (!date1904 && days > 60 ? 1 : 0)) * 86_400_000)
              .toISOString()
              .slice(0, 10);
      return id === 22 ? date + ' ' + time : date;
    }
    result.warn(
      'A worksheet uses custom display formatting. Compare the stored numbers and units with the original cells.',
    );
    return code ? raw + ' [format ' + code + ']' : raw;
  };
}

function spreadsheet(
  parts: Parts,
  path: string,
  page: number,
  strings: string[],
  result: SourceBuilder,
  options: ExtractOptions,
  display: (style: string, raw: string) => string,
) {
  const root = xml(parts, path);
  if (!root) {
    result.warn('A referenced worksheet is missing.');
    return;
  }
  for (const row of descendants(root, 'row')) {
    checkSignal(options.signal);
    const cells: string[] = [];
    let beyondLimit = false;
    for (const cell of descendants(row, 'c')) {
      const column = attr(cell, 'r').match(/^[A-Z]+/u)?.[0];
      const index = column
        ? [...column].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1
        : cells.length;
      if (index >= 256) {
        result.warn('A worksheet row exceeds 256 columns and was omitted. Review its complete contents in the original.');
        beyondLimit = true;
        break;
      }
      const type = attr(cell, 't'),
        cached = first(cell, 'v')?.textContent || '';
      let value = cached;
      if (type === 's') {
        const ref = cached.trim();
        const entry = /^\d+$/u.test(ref) ? strings[Number(ref)] : undefined;
        if (entry === undefined) result.warn('A worksheet shared string reference is missing or invalid. Check the original cell.');
        value = entry ?? '';
      }
      else if (type === 'inlineStr') value = runs(cell);
      else if (type === 'b') value = cached === '1' ? 'TRUE' : cached === '0' ? 'FALSE' : cached;
      else if (!type || type === 'n') value = display(attr(cell, 's'), cached);
      else if (type === 'e')
        result.warn('A formula contains a saved error value. Check the affected worksheet cell.');
      if (!value && first(cell, 'f'))
        result.warn(
          'Some worksheet formulas have no saved value. Recalculate and save the workbook to include them.',
        );
      cells[index] = value;
    }
    if (beyondLimit) continue;
    const fixed = Array.from(cells, (s) => s || '');
    result.native(page, fixed.join('\t'), 'table', fixed);
    if (result.full) {
      result.warn('The text limit was reached. Later rows need review.');
      return;
    }
  }
}

async function openDocument(
  parts: Parts,
  result: SourceBuilder,
  options: ExtractOptions,
  readImage: EmbeddedReader,
) {
  const root = xml(parts, 'content.xml');
  if (!root) throw new Error('The OpenDocument content part is missing.');
  const numbered = descendants(root, 'page').length || descendants(root, 'spreadsheet').length > 0;
  let page = numbered ? 0 : 1;
  for (const el of elements(root)) {
    checkSignal(options.signal);
    if (
      el.localName === 'page' ||
      (numbered && el.localName === 'table' && ancestor(el, 'spreadsheet')) ||
      el.localName === 'soft-page-break'
    ) {
      result.setPages(++page);
    }
    if (page > READER_LIMITS.pages || result.full) {
      result.warn('Later content exceeded the reader limit.');
      break;
    }
    if (['h', 'p'].includes(el.localName || '') && !ancestor(el, 'table-cell', 'annotation')) {
      result.native(
        Math.max(page, 1),
        odfText(el),
        el.localName === 'h' ? 'heading' : ancestor(el, 'list-item') ? 'list' : undefined,
      );
    } else if (el.localName === 'table-row') {
      const cells: string[] = [];
      for (const c of Array.from(el.childNodes).filter((c) => c.nodeType === 1) as XmlElement[]) {
        if (!['table-cell', 'covered-table-cell'].includes(c.localName || '')) continue;
        const text = descendants(c, 'p')
            .map((p) => odfText(p))
            .join(' '),
          count = Number(attr(c, 'number-columns-repeated') || 1);
        for (let n = 0; n < count && cells.length < 256; n++) cells.push(text);
        if (cells.length === 256) break;
      }
      result.native(Math.max(page, 1), cells.join('\t'), 'table', cells);
    } else if (el.localName === 'image') {
      const path = targetPath('content.xml', attr(el, 'href'));
      if (path && parts[path]) await readImage(parts[path], path, Math.max(page, 1));
      else result.warn('An external or unrecognized embedded image was skipped.');
    }
  }
}

export async function readOffice(
  bytes: Uint8Array,
  result: SourceBuilder,
  options: ExtractOptions,
  embedded?: EmbeddedReader,
) {
  const parts = unpack(bytes);
  let totalImages = 0;
  const seen = new Set<string>();
  const readImage: EmbeddedReader = async (data, name, page) => {
    if (seen.has(page + ':' + name)) return;
    seen.add(page + ':' + name);
    if (++totalImages > READER_LIMITS.embeddedImages) {
      result.warn('The embedded image limit was reached. Later images need review.');
      return;
    }
    if (!embedded || !imagePart.test(name)) {
      result.warn('An embedded figure requires visual review.');
      return;
    }
    try {
      await embedded(data, name, page);
    } catch (error) {
      checkSignal(options.signal);
      result.warn(
        'Page ' +
          page +
          ' contains an unreadable image. ' +
          (error instanceof Error ? error.message : 'Check the original.'),
      );
    }
  };
  if (parts['word/document.xml'])
    return wordOrSlide(parts, 'word/document.xml', 1, result, options, readImage);
  if (parts['content.xml']) return openDocument(parts, result, options, readImage);
  const presentation = Boolean(parts['ppt/presentation.xml']),
    main = presentation ? 'ppt/presentation.xml' : 'xl/workbook.xml';
  const root = xml(parts, main);
  if (!root) throw new Error('The archive does not contain a supported Office or OpenDocument file.');
  const rels = relationships(parts, main);
  const pages = descendants(root, presentation ? 'sldId' : 'sheet');
  const strings = !presentation && xml(parts, 'xl/sharedStrings.xml');
  const shared = strings ? descendants(strings, 'si').map(runs) : [];
  const display = worksheetDisplay(parts, root, result);
  result.setPages(pages.length);
  for (const [i, p] of pages.slice(0, READER_LIMITS.pages).entries()) {
    checkSignal(options.signal);
    const path = rels.get(relId(p));
    if (!path) {
      result.warn('A referenced slide or worksheet is missing.');
      continue;
    }
    options.onProgress?.({ phase: 'reading', page: i + 1, pages: pages.length });
    if (presentation) await wordOrSlide(parts, path, i + 1, result, options, readImage);
    else spreadsheet(parts, path, i + 1, shared, result, options, display);
  }
}
