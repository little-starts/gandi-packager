import {useEffect,useRef,useState} from 'react';
import {iconDependencyNotices,validateApplicationIcon,type ApplicationIcon} from '@gandi-packager/core';

export type SelectedIcon=ApplicationIcon&{name:string};
export function ApplicationIconInput({locale,disabled,value,onChange,onError}:{
  locale:'zh'|'en';disabled:boolean;value?:SelectedIcon;
  onChange:(icon:SelectedIcon|undefined)=>void;onError:(message:string)=>void;
}){
  const zh=locale==='zh',selection=useRef(0),[preview,setPreview]=useState('');
  useEffect(()=>()=>{selection.current++;},[]);
  useEffect(()=>{
    if(!value){setPreview('');return;}
    const url=URL.createObjectURL(new Blob([new Uint8Array(value.data).buffer],{type:value.mediaType}));
    setPreview(url);return ()=>URL.revokeObjectURL(url);
  },[value]);
  return <div className="application-icon">
    <label>{zh?'应用图标':'Application icon'}<input type="file" disabled={disabled} accept=".png,.ico,image/png,image/x-icon,image/vnd.microsoft.icon" onChange={async event=>{
      const file=event.currentTarget.files?.[0];event.currentTarget.value='';if(!file)return;
      const ticket=++selection.current;
      try{
        if(file.size>4*1024*1024)throw Error('INVALID_ICON');
        const icon=validateApplicationIcon(new Uint8Array(await file.arrayBuffer()));
        if(ticket===selection.current){onChange({...icon,name:file.name});onError('');}
      }catch{
        if(ticket===selection.current)onError(zh?'请选择不超过 4 MiB 的图标：PNG 尺寸为 1–1024 像素，ICO 各图像为 1–256 像素。':'Choose an icon up to 4 MiB: PNG dimensions 1–1024 pixels, ICO frames 1–256 pixels.');
      }
    }}/></label>
    {value&&<div className="application-icon-preview">{preview&&<img src={preview} alt="" width={32} height={32}/>}<span>{value.name}</span><button type="button" disabled={disabled} onClick={()=>{selection.current++;onChange(undefined);onError('');}}>{zh?'恢复默认图标':'Reset icon'}</button></div>}
    <p className="hint">{zh?'用于网页标签和桌面应用，推荐透明背景的 1024×1024 PNG；桌面导出时自动转换为平台所需格式。缩放后的图标居中保留比例。':'Used for the browser tab and desktop application. A transparent 1024×1024 PNG is recommended; desktop exports convert it to the required format. Resized icons are centered with their aspect ratio preserved.'}</p>
    <details><summary>{zh?'图标处理组件许可':'Icon processing licenses'}</summary><pre className="icon-notices">{iconDependencyNotices}</pre></details>
  </div>;
}
