import {useState} from 'react';
import {validateLoadingScreen, maximumLoadingCoverBytes, type LoadingScreenSettings} from '@gandi-packager/core';

export function LoadingScreenOptions({locale, value, onChange}: {locale: 'zh' | 'en'; value: LoadingScreenSettings; onChange(value: LoadingScreenSettings): void}) {
  const zh = locale === 'zh';
  const [error, setError] = useState('');
  async function upload(files: File[]) {
    try {
      if (files.length > 16 || files.reduce((total, file) => total + file.size, 0) > maximumLoadingCoverBytes) throw new Error(zh ? '最多 16 个封面，合计不超过 4 MiB。' : 'Use up to 16 covers, at most 4 MiB in total.');
      const placeholders = await Promise.all(files.map(async file => {
        if (/\.html?$/i.test(file.name)) return {type: 'html' as const, content: await file.text()};
        return await new Promise<string>((resolve, reject) => {const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('Unable to read cover.')); reader.readAsDataURL(file);});
      }));
      const next = validateLoadingScreen({...value, placeholders}); onChange(next); setError('');
    } catch (cause) {setError(String((cause as Error).message));}
  }
  return <details className="loading-screen-options"><summary>{zh ? '加载画面' : 'Loading screen'}</summary>
    <label>{zh ? '开场动画' : 'Intro animation'}<select value={value.intro} onChange={event => onChange({...value, intro: event.target.value as LoadingScreenSettings['intro']})}>
      <option value="classic">{zh ? '经典' : 'Classic'}</option><option value="unity">{zh ? '简洁单色' : 'Monochrome'}</option>
    </select></label>
    <label>{zh ? '提示文字（每行一条）' : 'Tips (one per line)'}<textarea value={value.tips.join('\n')} onChange={event => onChange({...value, tips: event.target.value.split('\n')})}/></label>
    <label>{zh ? '提示切换方式' : 'Tip rotation'}<select value={value.tipMode} onChange={event => onChange({...value, tipMode: event.target.value as LoadingScreenSettings['tipMode']})}>
      <option value="cycle">{zh ? '顺序轮播' : 'Cycle'}</option><option value="random">{zh ? '随机轮播' : 'Random'}</option><option value="random-fixed">{zh ? '随机固定一条' : 'Choose once'}</option>
    </select></label>
    <label className="check"><input type="checkbox" checked={value.showProgress} onChange={event => onChange({...value, showProgress: event.target.checked})}/>{zh ? '显示加载进度条' : 'Show loading progress'}</label>
    <label className="check"><input type="checkbox" checked={value.loadImmediately === true} onChange={event => onChange({...value, loadImmediately: event.target.checked})}/>{zh ? '不等待开场动画结束，直接加载' : 'Start loading immediately (do not wait for intro)'}</label>
    <label>{zh ? '上传封面（图片或 HTML，可多选）' : 'Upload covers (images or HTML, multiple files)'}<input type="file" multiple accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml,.html,.htm" onChange={event => {const files = [...event.target.files || []]; if (files.length) void upload(files); event.target.value = '';}}/></label>
    <p className="hint">{zh ? `已选择 ${value.placeholders.length} 个封面。开场后每两秒切换；HTML 封面在独立沙箱中展示，无法接收输入。` : `${value.placeholders.length} covers selected. Rotate every two seconds after the intro; HTML covers use an isolated sandbox without input.`}</p>
    {value.placeholders.length > 0 && <button type="button" onClick={() => {onChange({...value, placeholders: []}); setError('');}}>{zh ? '清除封面' : 'Clear covers'}</button>}
    {error && <p role="alert">{error}</p>}
  </details>;
}
