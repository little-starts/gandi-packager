import {type AudioSettings} from '@gandi-packager/core';

export function AudioOptions({locale, value, onChange}: {locale: 'zh' | 'en'; value: AudioSettings; onChange(value: AudioSettings): void}) {
  const zh = locale === 'zh';
  return <details className="audio-options"><summary>{zh ? '声音转换' : 'Sound conversion'}</summary>
    <label className="check"><input type="checkbox" checked={value.enabled} onChange={event => onChange({...value, enabled: event.target.checked})}/>{zh ? '将声音转换为 PCM WAV' : 'Convert sounds to PCM WAV'}</label>
    <p className="hint">{zh ? '支持 WAV、MP3 和 Ogg Vorbis，保留各场景的声音和声道。关闭时保留原始音频。' : 'Supports WAV, MP3 and Ogg Vorbis across scenes, preserving channels. Disable to retain original audio.'}</p>
    <label>{zh ? '声音采样率（Hz）' : 'Audio sample rate (Hz)'}<input type="number" min="8000" max="192000" step="1" disabled={!value.enabled} value={value.sampleRate} onChange={event => onChange({...value, sampleRate: Number(event.target.value)})}/></label>
  </details>;
}
