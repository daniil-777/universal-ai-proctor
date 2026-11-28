import { extractDocument } from '../../src/formats/index.ts';
self.onmessage = async (event: MessageEvent<File>) => {
  try {
    self.postMessage(await extractDocument(event.data, { assetBase: '/document-readers/' }));
  } catch (error) {
    self.postMessage({ failure: error instanceof Error ? error.message : String(error) });
  }
};
