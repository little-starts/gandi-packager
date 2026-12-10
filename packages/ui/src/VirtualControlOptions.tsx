import {useEffect, useState} from 'react';
import {validateVirtualLayout, type VirtualControlsSettings} from '@gandi-packager/core';

const preset = [
  {value: 'joystick-left', x: 80, y: 80, r: 50, slot: 'left'},
  {value: 'space', x: 80, y: 80, r: 26, slot: 'right'}
];
export function VirtualControlOptions({locale, value, onChange}: {locale: 'zh' | 'en'; value: VirtualControlsSettings; onChange(value: VirtualControlsSettings): void}) {
  const zh = locale === 'zh';
  const [text, setText] = useState('[]'), [error, setError] = useState('');
  useEffect(() => {setText(JSON.stringify(value.controls, null, 2)); setError('');}, [value]);
  const apply = (source: string) => {
    try {
      if (new TextEncoder().encode(source).length > 2 * 1024 * 1024) throw new Error(zh ? '布局文件超过 2 MiB' : 'Layout exceeds 2 MiB');
      const controls = validateVirtualLayout(JSON.parse(source));
      onChange({...value, source: 'custom', controls}); setError('');
    } catch (cause) {setError(String((cause as Error).message));}
  };
  return <details className="virtual-options"><summary>{zh ? '虚拟按键' : 'Virtual controls'}</summary>
    <label>{zh ? '按键布局' : 'Layout source'}<select value={value.source} onChange={event => onChange({...value,
      source: event.target.value as VirtualControlsSettings['source'], controls: []})}>
      <option value="project">{zh ? '使用作品布局' : 'Use project layout'}</option>
      <option value="custom">{zh ? '自定义布局' : 'Custom layout'}</option>
      <option value="off">{zh ? '关闭' : 'Off'}</option>
    </select></label>
    <label>{zh ? '显示方式' : 'Show controls'}<select value={value.visibility} disabled={value.source === 'off'} onChange={event => onChange({...value, visibility: event.target.value as VirtualControlsSettings['visibility']})}>
      <option value="touch">{zh ? '触控设备' : 'Touch devices'}</option>
      <option value="always">{zh ? '始终显示' : 'Always'}</option>
    </select></label>
    <p className="hint">{zh ? '自动读取作品的虚拟按键配置，无需安装摇杆扩展。摇杆积木仍需作品自带相应扩展。' : 'Reads the saved project layout without requiring an extension ID. Joystick blocks still require their project extension.'}</p>
    {value.source === 'custom' && <>
      <label>{zh ? '上传布局 JSON' : 'Upload layout JSON'}<input type="file" accept=".json,application/json" onChange={async event => {
        const file = event.target.files?.[0]; event.target.value = ''; if (!file) return;
        if (file.size > 2 * 1024 * 1024) {setError(zh ? '布局文件超过 2 MiB' : 'Layout exceeds 2 MiB'); return;}
        try {apply(await file.text());} catch (cause) {setError(String(cause));}
      }}/></label>
      <label>{zh ? '布局数据' : 'Layout data'}<textarea rows={8} value={text} onChange={event => setText(event.target.value)}/></label>
      <div className="actions"><button type="button" onClick={() => apply(text)}>{zh ? '应用布局' : 'Apply layout'}</button>
        <button type="button" onClick={() => apply(JSON.stringify(preset))}>{zh ? '摇杆与空格预设' : 'Joystick and space preset'}</button></div>
      <p className="hint">{zh ? 'x 为中心距 slot 指定侧边的距离，y 为中心距底边的距离，r 为半径；单位为缩放前像素。支持字母、数字、space、方向键及左右摇杆。' : 'x is centre distance from the slot side; y is centre distance from the bottom; r is radius, in pixels before responsive scaling. Supports letters, digits, space, arrows and two joysticks.'}</p>
      {error && <p role="alert">{error}</p>}
    </>}
  </details>;
}
