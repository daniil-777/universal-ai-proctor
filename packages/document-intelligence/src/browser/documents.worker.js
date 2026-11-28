import { createDocumentSession } from '../collection.ts';

let session, settingsKey;
self.onmessage = async ({data:{id,payload}}) => {
  try {
    if (payload.operation === 'reference') {
      const {referenceDescriptor}=await import('./referenceRaster.ts');
      const value=await referenceDescriptor(payload.frame);
      self.postMessage({id,type:'result',value});return;
    }
    const {assetBase,language='eng',handwriting=false,handwritingAdapter,paperDetection=true} = payload.settings;
    const key=JSON.stringify([assetBase,language,handwriting,handwritingAdapter,paperDetection]);
    if (key !== settingsKey) {
      session?.dispose();
      session=createDocumentSession({assetBase,language,handwriting,handwritingAdapter,paperDetection});
      settingsKey=key;
    }
    const value = payload.operation === 'frame'
      ? await session.readFrame(payload.frame)
      : await session.process(payload.files,{previous:payload.previous,onProgress:value=>self.postMessage({id,type:'progress',value})});
    self.postMessage({id,type:'result',value});
  } catch(error) { self.postMessage({id,type:'error',message:error instanceof Error ? error.message : String(error)}); }
};
