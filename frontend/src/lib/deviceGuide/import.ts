import type {ImportOptions} from '@cueveris/document-intelligence';
import {createBrowserDocumentEngine, type BrowserDocumentEngine} from '@cueveris/document-intelligence/browser';
export { DOCUMENT_ACCEPT as documentTypes } from '@cueveris/document-intelligence/formats';

export const assetBase = () => new URL(import.meta.env.BASE_URL + 'document-readers/', window.location.origin).href;
let engine:BrowserDocumentEngine | undefined;
/** The workspace owns one tab-scoped library instance for imports, page review and video. */
export function getDeviceEngine() {
  return engine ??= createBrowserDocumentEngine({assetBase:assetBase()});
}
export function releaseDeviceEngine() { engine?.dispose(); engine=undefined; }
export function importFiles(files:File[],options:ImportOptions) {
  return getDeviceEngine().importDocuments(files,options);
}
