import {type AudioSettings} from '@gandi-packager/core';
import {Field, Group, Toggle} from './controls';

export function AudioOptions({locale, value, onChange}: {locale: 'zh' | 'en'; value: AudioSettings; onChange(value: AudioSettings): void}) {
  const zh = locale === 'zh';
  return <Group title={zh ? '声音' : 'Sound'}>
    <Toggle label={zh ? '将声音转换为 PCM WAV' : 'Convert sounds to PCM WAV'} checked={value.enabled}
      hint={zh ? '支持 WAV、MP3 和 Ogg Vorbis，保留各场景的声音和声道。关闭时保留原始音频。' : 'Supports WAV, MP3 and Ogg Vorbis across scenes, preserving channels. Disable to retain original audio.'}
      onChange={enabled => onChange({...value, enabled})}/>
    <Field label={zh ? '声音采样率' : 'Audio sample rate'} off={!value.enabled}>
      <input className="gp-field num" type="number" min="8000" max="192000" step="1" aria-label={zh ? '声音采样率（Hz）' : 'Audio sample rate (Hz)'} disabled={!value.enabled} value={value.sampleRate} onChange={event => onChange({...value, sampleRate: Number(event.target.value)})}/>
      <span className="gp-unit">Hz</span>
    </Field>
  </Group>;
}
