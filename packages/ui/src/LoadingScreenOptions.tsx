import {useState} from 'react';
import {validateLoadingScreen, maximumLoadingCoverBytes, type LoadingScreenSettings} from '@gandi-packager/core';
import {Choices, Field, FileButton, Group, Segmented, Toggle} from './controls';

export function LoadingScreenOptions({locale, value, onChange, requireIntro = false}: {locale: 'zh' | 'en'; value: LoadingScreenSettings; onChange(value: LoadingScreenSettings): void;
  /** Host policy: hide the 'none' choice because every export must play an intro. */
  requireIntro?: boolean}) {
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
  const covers = value.placeholders;
  return <div className="loading-screen-options">
    <Group title={zh ? '开场动画' : 'Intro animation'}>
      <Choices label={zh ? '开场动画' : 'Intro animation'} value={value.intro} onChange={intro => onChange({...value, intro})} options={[
        {value: 'classic', title: zh ? '经典' : 'Classic', detail: zh ? '带品牌标志的开场' : 'Branded intro'},
        {value: 'unity', title: zh ? '简洁单色' : 'Monochrome', detail: zh ? '黑底，只显示进度' : 'Black background with progress only'},
        ...(requireIntro ? [] : [{value: 'none' as const, title: zh ? '无' : 'None', detail: zh ? '不播放开场，直接显示加载页' : 'Skip the intro and show the loading page at once'}])
      ]}/>
      {value.intro !== 'none' && <Toggle label={zh ? '不等待开场动画结束，直接加载' : 'Start loading immediately (do not wait for intro)'} checked={value.loadImmediately === true} onChange={loadImmediately => onChange({...value, loadImmediately})}/>}
    </Group>
    <Group title={zh ? '加载页' : 'Loading page'}>
      <Field label={zh ? '封面' : 'Covers'} hint={covers.length
        ? (zh ? `已选择 ${covers.length} 个封面。开场后每两秒切换；HTML 封面在独立沙箱中展示，无法接收输入。` : `${covers.length} covers selected. Rotate every two seconds after the intro; HTML covers use an isolated sandbox without input.`)
        : (zh ? '图片或 HTML，可多选；最多 16 个，合计不超过 4 MiB' : 'Images or HTML, multiple files; up to 16, at most 4 MiB in total')}>
        {covers.length > 0 && <div className="gp-thumbs">{covers.map((cover, index) => typeof cover === 'string'
          ? <img key={index} className="gp-thumb" src={cover} alt=""/>
          : <span key={index} className="gp-thumb">HTML</span>)}</div>}
        {covers.length > 0 && <button type="button" className="gp-btn sm ghost" onClick={() => {onChange({...value, placeholders: []}); setError('');}}>{zh ? '清除封面' : 'Clear covers'}</button>}
        <FileButton multiple accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml,.html,.htm" onFiles={files => void upload(files)}>{zh ? '上传封面' : 'Upload covers'}</FileButton>
      </Field>
      <Field label={zh ? '提示文字' : 'Tips'} hint={zh ? '每行一条' : 'One per line'} wide>
        <textarea className="gp-field" aria-label={zh ? '提示文字（每行一条）' : 'Tips (one per line)'} value={value.tips.join('\n')} onChange={event => onChange({...value, tips: event.target.value.split('\n')})}/>
      </Field>
      <Field label={zh ? '提示切换方式' : 'Tip rotation'}>
        <Segmented label={zh ? '提示切换方式' : 'Tip rotation'} value={value.tipMode} onChange={tipMode => onChange({...value, tipMode})}
          options={[['cycle', zh ? '顺序轮播' : 'Cycle'], ['random', zh ? '随机轮播' : 'Random'], ['random-fixed', zh ? '随机固定一条' : 'Choose once']] as const}/>
      </Field>
      <Toggle label={zh ? '显示加载进度条' : 'Show loading progress'} checked={value.showProgress} onChange={showProgress => onChange({...value, showProgress})}/>
    </Group>
    {error && <p role="alert" className="gp-alert">{error}</p>}
  </div>;
}
