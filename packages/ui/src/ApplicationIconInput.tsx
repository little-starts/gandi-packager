import {useEffect,useRef,useState} from 'react';
import {iconDependencyNotices,validateApplicationIcon,type ApplicationIcon} from '@gandi-packager/core';
import {Field,FileButton,Notices} from './controls';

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
  const choose=async(file:File)=>{
    const ticket=++selection.current;
    try{
      if(file.size>4*1024*1024)throw Error('INVALID_ICON');
      const icon=validateApplicationIcon(new Uint8Array(await file.arrayBuffer()));
      if(ticket===selection.current){onChange({...icon,name:file.name});onError('');}
    }catch{
      if(ticket===selection.current)onError(zh?'请选择不超过 4 MiB 的图标：PNG 尺寸为 1–1024 像素，ICO 各图像为 1–256 像素。':'Choose an icon up to 4 MiB: PNG dimensions 1–1024 pixels, ICO frames 1–256 pixels.');
    }
  };
  return <>
    <Field label={zh?'应用图标':'Application icon'}
      hint={<>{zh?'用于网页标签和桌面应用，推荐透明背景的 1024×1024 PNG；桌面导出时自动转换为平台所需格式。':'Used for the browser tab and desktop application. A transparent 1024×1024 PNG is recommended; desktop exports convert it to the required format.'}
        {value&&<span className="gp-filename">{value.name}</span>}</>}>
      <span className={`gp-icon${preview?'':' is-empty'}`}>{preview?<img src={preview} alt=""/>:<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="m4 16 5-5 4 4 2-2 5 5"/></svg>}</span>
      <FileButton accept=".png,.ico,image/png,image/x-icon,image/vnd.microsoft.icon" disabled={disabled} onFiles={([file])=>void choose(file)}>{value?(zh?'更换':'Replace'):(zh?'选择图标':'Choose icon')}</FileButton>
      {value&&<button type="button" className="gp-btn sm ghost" disabled={disabled} onClick={()=>{selection.current++;onChange(undefined);onError('');}}>{zh?'恢复默认图标':'Reset icon'}</button>}
    </Field>
    <Notices title={zh?'图标处理组件许可':'Icon processing licenses'} text={iconDependencyNotices}/>
  </>;
}
