import {useEffect, useState} from 'react';
import {validateVirtualLayout, type VirtualControlsSettings} from '@gandi-packager/core';
import {Choices, Field, FileButton, Group, Segmented} from './controls';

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
  return <div className="virtual-options">
    <Group title={zh ? '手机和平板上的按键' : 'Touch controls'} hint={zh ? '自动读取作品的虚拟按键配置，无需安装摇杆扩展。摇杆积木仍需作品自带相应扩展。' : 'Reads the saved project layout without requiring an extension ID. Joystick blocks still require their project extension.'}>
      <Choices label={zh ? '按键布局' : 'Layout source'} value={value.source} onChange={source => onChange({...value, source, controls: []})} options={[
        {value: 'project', title: zh ? '使用作品布局' : 'Use project layout', detail: zh ? '读取作品里保存的按键' : 'Read the layout saved in the project'},
        {value: 'custom', title: zh ? '自定义布局' : 'Custom layout', detail: zh ? '上传或编辑布局 JSON' : 'Upload or edit layout JSON'},
        {value: 'off', title: zh ? '关闭' : 'Off', detail: zh ? '不显示虚拟按键' : 'Hide virtual controls'}
      ]}/>
      <Field label={zh ? '显示方式' : 'Show controls'} off={value.source === 'off'}>
        <Segmented label={zh ? '显示方式' : 'Show controls'} value={value.visibility} disabled={value.source === 'off'} onChange={visibility => onChange({...value, visibility})}
          options={[['touch', zh ? '触控设备' : 'Touch devices'], ['always', zh ? '始终显示' : 'Always']] as const}/>
      </Field>
    </Group>
    {value.source === 'custom' && <section className="gp-group">
      <h3 className="gp-group-title">{zh ? '布局数据' : 'Layout data'}</h3>
      <textarea className="gp-code" rows={8} spellCheck={false} aria-label={zh ? '布局数据' : 'Layout data'} value={text} onChange={event => setText(event.target.value)}/>
      <div className="gp-actions">
        <FileButton accept=".json,application/json" onFiles={async ([file]) => {
          if (file.size > 2 * 1024 * 1024) {setError(zh ? '布局文件超过 2 MiB' : 'Layout exceeds 2 MiB'); return;}
          try {apply(await file.text());} catch (cause) {setError(String(cause));}
        }}>{zh ? '上传布局 JSON' : 'Upload layout JSON'}</FileButton>
        <button type="button" className="gp-btn sm" onClick={() => apply(JSON.stringify(preset))}>{zh ? '摇杆与空格预设' : 'Joystick and space preset'}</button>
        <button type="button" className="gp-btn sm tint" onClick={() => apply(text)}>{zh ? '应用布局' : 'Apply layout'}</button>
      </div>
      <p className="gp-group-hint">{zh ? 'x 为中心距 slot 指定侧边的距离，y 为中心距底边的距离，r 为半径；单位为缩放前像素。支持字母、数字、space、方向键及左右摇杆。' : 'x is centre distance from the slot side; y is centre distance from the bottom; r is radius, in pixels before responsive scaling. Supports letters, digits, space, arrows and two joysticks.'}</p>
      {error && <p role="alert" className="gp-alert">{error}</p>}
    </section>}
  </div>;
}
