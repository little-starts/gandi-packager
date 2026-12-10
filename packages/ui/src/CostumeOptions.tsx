import type {CostumeSettings} from '@gandi-packager/core';

export function CostumeOptions({locale, value, onChange}: {locale: 'zh' | 'en'; value: CostumeSettings; onChange(value: CostumeSettings): void}) {
  const zh = locale === 'zh';
  return <details className="costume-options"><summary>{zh ? '造型转换与预热' : 'Costume conversion and preloading'}</summary>
    <label className="check"><input type="checkbox" checked={value.bake} onChange={event => onChange({...value, bake: event.target.checked})}/>{zh ? '将静态 SVG 造型转换为 PNG' : 'Bake static SVG costumes to PNG'}</label>
    <p className="hint">{zh ? '减少运行时矢量绘制工作，放大后清晰度受所选倍率限制。动画、paint2 造型及无法等价转换的内容保留原格式。' : 'Reduces vector rasterization at runtime. Zoom detail is limited by the selected scale. Animated, paint2 and unsupported costumes keep their original format.'}</p>
    <label>{zh ? '烘焙清晰度' : 'Bake resolution'}<select disabled={!value.bake} value={value.scale} onChange={event => onChange({...value, scale: Number(event.target.value) as 2 | 4})}><option value="2">2×</option><option value="4">4×</option></select></label>
    <label className="check"><input type="checkbox" checked={!!value.preload} onChange={event => onChange({...value, preload: event.target.checked})}/>{zh ? '启动前预热所有造型' : 'Preload all costumes before starting'}</label>
    <p className="hint">{zh ? '独立于 PNG 转换。增加加载时间；纹理和碰撞轮廓遵守 Gandi 的内存预算，超出预算的部分在使用时加载。' : 'Independent of PNG conversion. Increases loading time; textures and collision masks respect Gandi memory budgets, with remaining work loaded on demand.'}</p>
  </details>;
}
