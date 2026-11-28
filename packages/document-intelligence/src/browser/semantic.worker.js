import { generateInBrowser } from '../semantic/inference.ts';

self.onmessage = async ({data:{id,payload}}) => {
  try {
    const value = await generateInBrowser(payload.request,{assetBase:payload.assetBase,onProgress:value=>self.postMessage({id,type:'progress',value})});
    self.postMessage({id,type:'result',value});
  } catch(error) { self.postMessage({id,type:'error',name:error instanceof Error ? error.name : 'Error',message:error instanceof Error ? error.message : String(error)}); }
};
