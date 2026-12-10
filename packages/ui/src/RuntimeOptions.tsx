import type {PlayerOptions, PlayerOptionConstraints} from '@gandi-packager/core';

interface Props {
  locale: 'zh' | 'en';
  value: PlayerOptions;
  constraints: PlayerOptionConstraints;
  onChange<K extends keyof PlayerOptions>(key: K, value: PlayerOptions[K]): void;
}

export function RuntimeOptions({locale,value,constraints,onChange}: Props) {
  const zh=locale==='zh';
  const flags={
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
  const resizeLabels={
    'preserve-ratio':zh?'保持舞台比例':'Preserve stage aspect ratio',
    stretch:zh?'拉伸填满窗口':'Stretch to fill window',
    'dynamic-resize':zh?'舞台尺寸跟随窗口':'Stage size follows window',
    'dynamic-fit-width':zh?'固定舞台宽度，动态调整高度':'Fixed stage width, dynamic height',
    'dynamic-fit-height':zh?'固定舞台高度，动态调整宽度':'Fixed stage height, dynamic width'
  };
  return <details className="runtime-options"><summary>{zh?'运行设置':'Runtime settings'}</summary>
    <p className="hint">{zh?'帧率 0 表示跟随显示器刷新率。设置将在作品加载后应用。':'Frame rate 0 follows the display refresh rate. Settings apply after the project loads.'}</p>
    {Object.entries(flags).map(([name,label])=>{
      const key=name as keyof typeof flags;
      return <label className="check" key={key}><input type="checkbox" checked={value[key]} disabled={constraints[key]?.length===1 || (key==='warpTimer'&&!value.compiler)} onChange={event=>onChange(key,event.target.checked)}/>{label}</label>;
    })}
    <p className="hint">{zh?'素材内存选项在播放器创建时生效，并停用原始素材库索引。需要素材库、读取原始造型/声音或导出作品的扩展请保留素材。':'Media retention is chosen when the player is created; releasing media disables the source-library index. Keep source media for library access, extensions that read costumes/sounds or project export.'}</p>
    <div className="runtime-options-fields">
      <label>{zh?'SVG 整张纹理与烘焙 PNG 的最大边长':'Maximum SVG texture / baked PNG edge'}<input type="number" min="256" max="16384" step="1" value={value.maxTextureDimension} disabled={constraints.maxTextureDimension?.length===1} onChange={event=>onChange('maxTextureDimension',Number(event.target.value))}/></label>
      <p className="hint">{zh?'默认 2048 像素。超限 SVG 保留原文件；运行时按 Gandi 的预算使用瓦片，调大此值不会增加显存预算。':'Defaults to 2048 pixels. Oversize SVGs stay vector. Gandi keeps its tile and memory budgets when this limit increases.'}</p>
      <label>{zh?'画面缩放':'Display scaling'}<select value={value.resizeMode} disabled={constraints.resizeMode?.length===1} onChange={event=>onChange('resizeMode',event.target.value as PlayerOptions['resizeMode'])}>
        {(constraints.resizeMode || Object.keys(resizeLabels) as PlayerOptions['resizeMode'][]).map(mode=><option key={mode} value={mode}>{resizeLabels[mode]}</option>)}
      </select></label>
      {constraints.maxClones?<label>{zh?'每场景克隆上限':'Clone limit per scene'}<select value={value.maxClones} disabled={constraints.maxClones.length===1} onChange={event=>onChange('maxClones',event.target.value==='unlimited'?'unlimited':Number(event.target.value))}>{constraints.maxClones.map(limit=><option key={limit} value={limit}>{limit==='unlimited'?(zh?'不限制':'Unlimited'):limit}</option>)}</select></label>:<>
        <label className="check"><input type="checkbox" checked={value.maxClones==='unlimited'} onChange={event=>onChange('maxClones',event.target.checked?'unlimited':300)}/>{zh?'不限制克隆数量':'Unlimited clones'}</label>
        {value.maxClones!=='unlimited'&&<label>{zh?'每场景克隆上限':'Clone limit per scene'}<input type="number" min="0" step="1" value={value.maxClones} onChange={event=>onChange('maxClones',Number(event.target.value))}/></label>}
      </>}
    </div>
  </details>;
}
