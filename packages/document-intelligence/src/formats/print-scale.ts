import {inkThreshold,luma,type Raster} from '../learned/pixels.ts';
import {READER_LIMITS} from './types.ts';

/** Bound a small-print enlargement by the same side and pixel budgets as the decoder. */
export function availablePrintScale(width:number,height:number) {
  if(Math.max(width,height)<600)return 1;
  return Math.min(2, READER_LIMITS.rasterSide/Math.max(width,height),
    Math.sqrt(READER_LIMITS.renderPixels/(width*height)));
}

/** Estimate printed line height in four columns before starting OCR. Local row
 * projections avoid merging text across unrelated columns. Long rules, large
 * graphics and dark photographs cannot on their own trigger the small-print path. */
export function hasSmallPrint(image:Raster) {
  const cutoff=inkThreshold(image), heights:number[]=[];
  const stride=Math.max(1,Math.ceil(image.width/400));
  let ink=0,samples=0;
  for(let column=0;column<4;column++){
    const x0=Math.floor(image.width*(column+.08)/4),x1=Math.floor(image.width*(column+.92)/4);
    const width=Math.ceil((x1-x0)/stride);
    let rows=0;
    for(let y=0;y<=image.height;y++){
      let count=0;
      if(y<image.height){
        for(let x=x0;x<x1;x+=stride)if(luma(image,x,y)<=cutoff)count++;
        ink+=count;samples+=width;
      }
      if(count>=Math.max(2,width*.035) && count<width*.60)rows++;
      else {
        if(rows>=5 && rows<=45)heights.push(rows);
        rows=0;
      }
    }
  }
  if(heights.length<12 || ink>samples*.25)return false;
  heights.sort((a,b)=>a-b);
  return heights[Math.floor(heights.length/2)]<=17;
}
