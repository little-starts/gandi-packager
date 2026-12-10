import {Data,NtExecutable,NtExecutableResource,Resource} from 'resedit';
import type {ApplicationIcon} from '../application-icon';
import {PackagerError} from '../errors';

/** Resource edits only; no child process, source evaluation or upstream packager code. */
export function installWindowsIcon(binary:Uint8Array,icon:ApplicationIcon):Uint8Array {
  try{
    const executable=NtExecutable.from(binary,{ignoreCert:true});
    const resources=NtExecutableResource.from(executable);
    let images:Array<Data.IconItem|Data.RawIconItem>;
    if(icon.mediaType==='image/png'){
      const view=new DataView(icon.data.buffer,icon.data.byteOffset,icon.data.byteLength);
      images=[Data.RawIconItem.from(icon.data,view.getUint32(16),view.getUint32(20),32)];
    }else images=Data.IconFile.from(icon.data).icons.map(item=>item.data);
    const groups=Resource.IconGroupEntry.fromEntries(resources.entries);
    for(const group of groups.length?groups:[{id:1,lang:1033}]){
      Resource.IconGroupEntry.replaceIconsForResource(resources.entries,group.id,group.lang,images);
    }
    resources.outputResource(executable);
    return new Uint8Array(executable.generate());
  }catch{throw new PackagerError('DESKTOP_ICON','Could not install the application icon into the Windows executable.');}
}
