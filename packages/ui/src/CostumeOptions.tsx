import type {CostumeSettings} from '@gandi-packager/core';
import {Field, Group, Segmented, Toggle} from './controls';

export function CostumeOptions({locale, value, onChange}: {locale: 'zh' | 'en'; value: CostumeSettings; onChange(value: CostumeSettings): void}) {
  const zh = locale === 'zh';
  return <Group title={zh ? '造型' : 'Costumes'}>
    <Toggle label={zh ? '将静态 SVG 造型转换为 PNG' : 'Bake static SVG costumes to PNG'} checked={value.bake}
      hint={zh ? '减少运行时矢量绘制工作，放大后清晰度受所选倍率限制。动画、paint2 造型及无法等价转换的内容保留原格式。' : 'Reduces vector rasterization at runtime. Zoom detail is limited by the selected scale. Animated, paint2 and unsupported costumes keep their original format.'}
      onChange={bake => onChange({...value, bake})}/>
    <Field label={zh ? '烘焙清晰度' : 'Bake resolution'} off={!value.bake}>
      <Segmented label={zh ? '烘焙清晰度' : 'Bake resolution'} value={value.scale} disabled={!value.bake}
        options={[[2, '2×'], [4, '4×']] as const} onChange={scale => onChange({...value, scale})}/>
    </Field>
    <Toggle label={zh ? '启动前预热所有造型' : 'Preload all costumes before starting'} checked={!!value.preload}
      hint={zh ? '独立于 PNG 转换。增加加载时间；纹理和碰撞轮廓遵守 Gandi 的内存预算，超出预算的部分在使用时加载。' : 'Independent of PNG conversion. Increases loading time; textures and collision masks respect Gandi memory budgets, with remaining work loaded on demand.'}
      onChange={preload => onChange({...value, preload})}/>
  </Group>;
}
