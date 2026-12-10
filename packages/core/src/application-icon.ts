import {PackagerError} from './errors';

export interface ApplicationIcon {data:Uint8Array;mediaType:'image/png'|'image/x-icon'}
const maximumBytes=4*1024*1024;
const pngSignature=[137,80,78,71,13,10,26,10];
const invalid=():never=>{throw new PackagerError('INVALID_ICON','Choose an icon up to 4 MiB: PNG dimensions 1–1024 pixels, ICO frames 1–256 pixels.');};
const isPNG=(data:Uint8Array)=>pngSignature.every((value,index)=>data[index]===value);

function pngSize(data:Uint8Array) {
  if(data.length<45||!isPNG(data))invalid();
  const view=new DataView(data.buffer,data.byteOffset,data.byteLength);
  let width=0,height=0,offset=8,hasImage=false,ended=false;
  while(offset+12<=data.length){
    const size=view.getUint32(offset),end=offset+12+size;
    if(end>data.length)invalid();
    const type=String.fromCharCode(...data.subarray(offset+4,offset+8));
    let crc=0xffffffff;
    for(let at=offset+4;at<end-4;at++){
      crc^=data[at];for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
    }
    if(((crc^0xffffffff)>>>0)!==view.getUint32(end-4))invalid();
    if(offset===8){
      if(type!=='IHDR'||size!==13)invalid();
      width=view.getUint32(offset+8);height=view.getUint32(offset+12);
      const depth=data[offset+16],color=data[offset+17];
      const depths:Record<number,number[]>={0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]};
      if(!depths[color]?.includes(depth)||data[offset+18]!==0||data[offset+19]!==0||data[offset+20]>1)invalid();
      if(width<1||height<1||width>1024||height>1024)invalid();
    }else if(type==='IHDR')invalid();
    if(type==='IDAT')hasImage=true;
    if(type==='IEND'){if(size!==0||end!==data.length)invalid();ended=true;break;}
    offset=end;
  }
  if(!ended||!hasImage)invalid();
  return {width,height};
}

/** Validate before runtime loading or executable parsing; do not trust a MIME label. */
export function validateApplicationIcon(input:Uint8Array,pngDimensionLimit=1024):ApplicationIcon {
  if(!(input instanceof Uint8Array)||input.length<6||input.length>maximumBytes||!Number.isInteger(pngDimensionLimit)||pngDimensionLimit<1||pngDimensionLimit>1024)invalid();
  const data=new Uint8Array(input);
  if(isPNG(data)){const {width,height}=pngSize(data);if(width>pngDimensionLimit||height>pngDimensionLimit)invalid();return {data,mediaType:'image/png'};}
  const view=new DataView(data.buffer),count=view.getUint16(4,true);
  if(view.getUint16(0,true)!==0||view.getUint16(2,true)!==1||count<1||count>32||6+16*count>data.length)invalid();
  const ranges:Array<{start:number;end:number}>=[];
  for(let index=0;index<count;index++){
    const entry=6+16*index,width=data[entry]||256,height=data[entry+1]||256;
    const size=view.getUint32(entry+8,true),start=view.getUint32(entry+12,true),end=start+size;
    if(data[entry+3]!==0||size<8||start<6+16*count||end>data.length||ranges.some(range=>start<range.end&&end>range.start))invalid();
    ranges.push({start,end});
    const image=data.subarray(start,end);
    if(isPNG(image)){
      const dimensions=pngSize(image);if(dimensions.width!==width||dimensions.height!==height)invalid();
    }else{
      // The resource editor supports the standard uncompressed Windows DIB.
      // Bound palette and pixel sizes before its parser can allocate buffers.
      if(size<40||view.getUint32(start,true)!==40||view.getInt32(start+4,true)!==width||view.getInt32(start+8,true)!==2*height||view.getUint16(start+12,true)!==1||view.getUint32(start+16,true)!==0)invalid();
      const depth=view.getUint16(start+14,true),colors=view.getUint32(start+32,true);
      if(![1,4,8,16,24,32].includes(depth)||colors>(depth<=8?2**depth:256))invalid();
      const palette=colors||(depth<=8?2**depth:0),pixels=Math.ceil(width*depth/32)*4*height;
      if(40+palette*4+pixels>size)invalid();
    }
  }
  return {data,mediaType:'image/x-icon'};
}
