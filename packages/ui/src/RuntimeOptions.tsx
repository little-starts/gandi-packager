import type {PlayerOptionConstraints, PlayerOptions} from '@gandi-packager/core';
import {Field, Group, Toggle} from './controls';

interface Props {
  locale: 'zh' | 'en';
  value: PlayerOptions;
  constraints: PlayerOptionConstraints;
  onChange<K extends keyof PlayerOptions>(key: K, value: PlayerOptions[K]): void;
}

type Flag = 'turbo' | 'compiler' | 'warpTimer' | 'interpolation' | 'highQualityPen' | 'packagedRuntime' | 'playerStageCompatibility' | 'fencing' | 'showControls' | 'showPauseButton' | 'closeWhenStopped';

export function RuntimeOptions({locale,value,constraints,onChange}: Props) {
  const zh=locale==='zh';
  const label:Record<Flag,string>={
    turbo:zh?'加速模式':'Turbo mode',
    compiler:zh?'启用编译器':'Enable compiler',
    warpTimer:zh?'为编译的无刷新循环计时':'Time compiled warp loops',
    interpolation:zh?'运动插值':'Motion interpolation',
    highQualityPen:zh?'高质量渲染':'High-quality rendering',
    packagedRuntime:zh?'加载后释放原始素材以节省内存':'Release original media after loading to save memory',
    playerStageCompatibility:zh?'兼容旧播放器舞台 DOM':'Historical player stage DOM compatibility',
    fencing:zh?'限制角色移出舞台':'Keep sprites within stage bounds',
    showControls:zh?'显示控制栏（菜单按钮）':'Show control bar (menu button)',
    showPauseButton:zh?'显示暂停 / 继续按钮':'Show pause / resume button',
    closeWhenStopped:zh?'作品停止后关闭窗口':'Close window when the project stops'
  };
  const hint:Partial<Record<Flag,string>>={
    compiler:zh?'把积木编译成 JavaScript 运行，大多数作品会更快':'Compiles blocks to JavaScript; most projects run faster',
    interpolation:zh?'在高刷新率屏幕上让动作更顺滑':'Smoother motion on high refresh rate displays',
    packagedRuntime:zh?'素材内存选项在播放器创建时生效，并停用原始素材库索引。需要素材库、读取原始造型/声音或导出作品的扩展请保留素材。':'Media retention is chosen when the player is created; releasing media disables the source-library index. Keep source media for library access, extensions that read costumes/sounds or project export.'
  };
  const unsupported=zh?'当前运行时不支持':'Not supported by this runtime';
  const flag=(key:Flag)=>{
    const locked=constraints[key]?.length===1;
    const disabled=locked||(key==='warpTimer'&&!value.compiler);
    return <Toggle key={key} label={label[key]} hint={hint[key]} checked={value[key]} disabled={disabled}
      note={locked&&!value[key]?unsupported:undefined} onChange={checked=>onChange(key,checked)}/>;
  };
  const resizeLabels={
    'preserve-ratio':zh?'保持舞台比例':'Preserve stage aspect ratio',
    stretch:zh?'拉伸填满窗口':'Stretch to fill window',
    'dynamic-resize':zh?'舞台尺寸跟随窗口':'Stage size follows window',
    'dynamic-fit-width':zh?'固定舞台宽度，动态调整高度':'Fixed stage width, dynamic height',
    'dynamic-fit-height':zh?'固定舞台高度，动态调整宽度':'Fixed stage height, dynamic width'
  };
  const clonesLocked=constraints.maxClones?.length===1;
  return <div className="runtime-options">
    <Group title={zh?'性能':'Performance'}>
      {flag('compiler')}{flag('warpTimer')}{flag('turbo')}{flag('interpolation')}
      <Field label={zh?'每场景克隆上限':'Clone limit per scene'} off={clonesLocked}>
        {constraints.maxClones
          ?<select className="gp-field" aria-label={zh?'每场景克隆上限':'Clone limit per scene'} value={value.maxClones} disabled={clonesLocked} onChange={event=>onChange('maxClones',event.target.value==='unlimited'?'unlimited':Number(event.target.value))}>
            {constraints.maxClones.map(limit=><option key={limit} value={limit}>{limit==='unlimited'?(zh?'不限制':'Unlimited'):limit}</option>)}
          </select>
          :<>
            {value.maxClones!=='unlimited'&&<input className="gp-field num" type="number" min="0" step="1" aria-label={zh?'每场景克隆上限':'Clone limit per scene'} value={value.maxClones} onChange={event=>onChange('maxClones',Number(event.target.value))}/>}
            <label className="gp-inline-check"><input type="checkbox" checked={value.maxClones==='unlimited'} onChange={event=>onChange('maxClones',event.target.checked?'unlimited':300)}/>{zh?'不限制':'Unlimited'}</label>
          </>}
      </Field>
    </Group>
    <Group title={zh?'画面':'Display'}>
      {flag('highQualityPen')}{flag('fencing')}
      <Field label={zh?'画面缩放':'Display scaling'} hint={zh?'窗口和舞台比例不一致时怎么铺':'How the stage fills a window of a different shape'} off={constraints.resizeMode?.length===1}>
        <select className="gp-field" aria-label={zh?'画面缩放':'Display scaling'} value={value.resizeMode} disabled={constraints.resizeMode?.length===1} onChange={event=>onChange('resizeMode',event.target.value as PlayerOptions['resizeMode'])}>
          {(constraints.resizeMode || Object.keys(resizeLabels) as PlayerOptions['resizeMode'][]).map(mode=><option key={mode} value={mode}>{resizeLabels[mode]}</option>)}
        </select>
      </Field>
      <Field label={zh?'SVG 整张纹理与烘焙 PNG 的最大边长':'Maximum SVG texture / baked PNG edge'}
        hint={zh?'默认 2048 像素。超限 SVG 保留原文件；运行时按 Gandi 的预算使用瓦片，调大此值不会增加显存预算。':'Defaults to 2048 pixels. Oversize SVGs stay vector. Gandi keeps its tile and memory budgets when this limit increases.'}
        off={constraints.maxTextureDimension?.length===1}>
        <input className="gp-field num" type="number" min="256" max="16384" step="1" aria-label={zh?'最大边长':'Maximum edge'} value={value.maxTextureDimension} disabled={constraints.maxTextureDimension?.length===1} onChange={event=>onChange('maxTextureDimension',Number(event.target.value))}/>
        <span className="gp-unit">{zh?'像素':'px'}</span>
      </Field>
    </Group>
    <Group title={zh?'播放器':'Player'} hint={zh?'帧率 0 表示跟随显示器刷新率。设置将在作品加载后应用。':'Frame rate 0 follows the display refresh rate. Settings apply after the project loads.'}>
      {flag('showControls')}{flag('showPauseButton')}{flag('closeWhenStopped')}{flag('packagedRuntime')}{flag('playerStageCompatibility')}
    </Group>
  </div>;
}
