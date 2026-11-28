import {describeReferencePixels} from '../decision/reference.ts';

/** Keep tiny descriptors in the guide session. The worker releases decoded pixels after each sample. */
export async function referenceDescriptor(image:Blob) {
  if (!image.size || image.size>12*1024*1024 || !['image/png','image/jpeg','image/webp'].includes(image.type))
    throw new Error('Choose a JPEG, PNG or WebP image up to 12 MiB.');
  const size=96;
  const bitmap=await createImageBitmap(image,{resizeWidth:size,resizeHeight:size,resizeQuality:'high'});
  try {
    const context=new OffscreenCanvas(size,size).getContext('2d',{willReadFrequently:true});
    if (!context) throw new Error('This browser could not read the reference image.');
    context.fillStyle='white';context.fillRect(0,0,size,size);context.drawImage(bitmap,0,0,size,size);
    return describeReferencePixels(context.getImageData(0,0,size,size).data,size,size);
  } finally {bitmap.close();}
}
