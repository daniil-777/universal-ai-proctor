import { DOMParser, type Element as XmlElement } from '@xmldom/xmldom';
import { inflateSync } from 'fflate';
import { checkSignal, READER_LIMITS, SourceBuilder } from './types.ts';

function tree(source: string) {
  if (/<!\s*ENTITY\b|<!\s*DOCTYPE[^>]+(?:SYSTEM|PUBLIC|\[)/iu.test(source))
    throw new Error('External XML declarations are unsupported.');
  return new DOMParser({
    onError(level) {
      if (level !== 'warning') throw new Error('The diagram XML is malformed.');
    },
  }).parseFromString(source, 'application/xml').documentElement!;
}
const all = (el: XmlElement, name: string) => Array.from(el.getElementsByTagNameNS('*', name));
const tagName = (el: XmlElement) => (el.localName || el.nodeName).toLowerCase();
function label(value: string) {
  return value
    .replace(/<(?:br|\/p|\/div)\s*\/?>/gi, ' ')
    .replace(/<\/?[a-z][\w:-]*(?:\s+[^>]{0,280})?\/?>/giu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}
function addEdge(
  result: SourceBuilder,
  page: number,
  names: Map<string, string>,
  from: string | null,
  to: string | null,
  condition?: string | null,
) {
  const before = names.get(from || ''),
    after = names.get(to || '');
  if (!before || !after) {
    result.warn('A diagram connector has an unlabeled endpoint. Review the original diagram.');
    return;
  }
  // A literal "|" is valid inside a modelled predicate and also delimits a Mermaid edge.
  // Use a visible equivalent in the normalized label and keep the original predicate for inspection.
  const guard = condition ? '|' + label(condition).replace(/\|/g, '｜') + '| ' : '';
  result.add({
    page,
    kind: 'diagram',
    method: 'native',
    text: before + ' → ' + guard + after,
    ...(condition && { sourceCondition: condition }),
  });
}

function bpmn(root: XmlElement, result: SourceBuilder) {
  const processes = root.localName === 'process' ? [root] : all(root, 'process');
  if (!processes.length) result.warn('This BPMN file contains no process definition.');
  for (const process of processes) readBpmnProcess(process, result);
}
function readBpmnProcess(root: XmlElement, result: SourceBuilder) {
  const names = new Map<string, string>();
  const defaults = new Set<string>();
  for (const el of all(root, '*')) {
    if (!/(?:Task|task|Gateway|Event|subProcess|callActivity)$/u.test(el.localName || el.nodeName)) continue;
    const fallback = el.getAttribute('default');
    if (fallback) defaults.add(fallback);
    const id = el.getAttribute('id'),
      name = el.getAttribute('name');
    if (id && name) {
      names.set(id, name);
      const activity = /(?:task|subProcess|callActivity)$/iu.test(el.localName || el.nodeName);
      result.add({
        page: 1,
        kind: 'diagram',
        method: 'native',
        text: name,
        ...(activity && { role: 'activity' as const }),
      });
    }
  }
  for (const flow of all(root, 'sequenceFlow')) {
    const title = flow.getAttribute('name') || '';
    const expression = all(flow, 'conditionExpression')[0]?.textContent?.trim() || '';
    const condition =
      [title, expression && expression !== title ? expression : ''].filter(Boolean).join(' · ') ||
      (defaults.has(flow.getAttribute('id') || '') ? 'Otherwise' : '');
    addEdge(result, 1, names, flow.getAttribute('sourceRef'), flow.getAttribute('targetRef'), condition);
  }
}

function unpackGraphText(text: string) {
  if (text.trim().startsWith('<')) return tree(text);
  const packed = Uint8Array.from(atob(text.trim()), (c) => c.charCodeAt(0));
  const plain = inflateSync(packed, { out: new Uint8Array(READER_LIMITS.xmlBytes + 1) });
  if (plain.length > READER_LIMITS.xmlBytes)
    throw new Error('This diagram exceeds the expanded document limit.');
  return tree(decodeURIComponent(new TextDecoder().decode(plain)));
}
function drawio(root: XmlElement, result: SourceBuilder, signal?: AbortSignal) {
  const pages = root.localName === 'mxGraphModel' ? [root] : all(root, 'diagram');
  result.setPages(pages.length);
  for (const [i, el] of pages.slice(0, READER_LIMITS.pages).entries()) {
    checkSignal(signal);
    const graph =
      el.localName === 'mxGraphModel'
        ? el
        : all(el, 'mxGraphModel')[0] || unpackGraphText(el.textContent || '');
    const cells = all(graph, 'mxCell'),
      names = new Map<string, string>();
    for (const cell of cells.filter((c) => c.getAttribute('vertex') === '1')) {
      const parent = cell.parentNode as XmlElement,
        isObject = ['object', 'UserObject'].includes(parent?.localName || '');
      const id = cell.getAttribute('id') || (isObject && parent.getAttribute('id'));
      const value = label(cell.getAttribute('value') || (isObject && parent.getAttribute('label')) || '');
      if (id && value) {
        names.set(id, value);
        result.native(i + 1, value, 'diagram');
      }
    }
    for (const cell of cells.filter((c) => c.getAttribute('edge') === '1')) {
      const style = cell.getAttribute('style') || '';
      // diagrams.net uses a classic arrow at the target unless explicitly suppressed.
      if (!/(?:^|;)endArrow=none(?:;|$)/i.test(style))
        addEdge(
          result,
          i + 1,
          names,
          cell.getAttribute('source'),
          cell.getAttribute('target'),
          cell.getAttribute('value'),
        );
      if (/(?:^|;)startArrow=(?!none(?:;|$))[^;]+/i.test(style))
        addEdge(result, i + 1, names, cell.getAttribute('target'), cell.getAttribute('source'));
    }
  }
}

export function readMarkup(source: string, ext: string, result: SourceBuilder, signal?: AbortSignal) {
  const root = tree(source);
  if (ext === '.bpmn') return bpmn(root, result);
  if (ext === '.drawio') return drawio(root, result, signal);
  if (ext === '.svg') {
    for (const title of all(root, 'title')) result.native(1, title.textContent || '', 'caption');
    for (const text of all(root, 'text')) result.native(1, text.textContent || '', 'diagram');
    if (all(root, 'path').length || all(root, 'line').length)
      result.warn('SVG labels were extracted. Check connector direction against the drawing.');
    return;
  }
}
