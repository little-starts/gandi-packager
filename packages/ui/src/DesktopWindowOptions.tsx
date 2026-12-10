import type {ElectronSettings} from '@gandi-packager/core';

export function DesktopWindowOptions({locale,settings,onChange}: {
  locale:'zh'|'en'; settings:ElectronSettings; onChange:(settings:ElectronSettings)=>void;
}) {
  const zh=locale==='zh';
  return <>
    <label>{zh ? '应用文件名（留空使用作品名）' : 'Application filename (defaults to project title)'}<input maxLength={120} value={settings.packageName || ''} onChange={event => onChange({...settings,packageName:event.target.value})}/></label>
    <label>{zh ? '应用版本' : 'Application version'}<input placeholder="1.0.0" value={settings.version || ''} onChange={event => onChange({...settings,version:event.target.value})}/></label>
    <label>{zh ? '应用版本号（version code）' : 'Application version code'}<input type="number" min={1} max={Number.MAX_SAFE_INTEGER} step={1} value={settings.versionCode ?? 1} onChange={event => onChange({...settings,versionCode:event.target.valueAsNumber})}/></label>
    <p className="hint">{zh ? '每次发布更新时填写更大的正整数，例如 1、2、3。更新服务按此编号判断新旧版本。' : 'Use a larger positive integer for each release, such as 1, 2, 3. The update service compares this code to determine release order.'}</p>
    <label>{zh ? '启动窗口' : 'Launch window'}<select value={settings.windowMode || 'window'} onChange={event => onChange({...settings,windowMode:event.target.value as ElectronSettings['windowMode']})}>
      <option value="window">{zh ? '普通窗口' : 'Normal window'}</option><option value="maximize">{zh ? '最大化' : 'Maximized'}</option><option value="fullscreen">{zh ? '全屏' : 'Fullscreen'}</option>
    </select></label>
    <label>{zh ? '窗口边框' : 'Window frame'}<select value={settings.windowControls || 'default'} onChange={event => onChange({...settings,windowControls:event.target.value as ElectronSettings['windowControls']})}>
      <option value="default">{zh ? '系统边框' : 'System frame'}</option><option value="frameless">{zh ? '无边框' : 'Frameless'}</option>
    </select></label>
    <label>{zh ? '按 Esc 时' : 'Escape key'}<select value={settings.escapeBehavior || 'unfullscreen-only'} onChange={event => onChange({...settings,escapeBehavior:event.target.value as ElectronSettings['escapeBehavior']})}>
      <option value="unfullscreen-only">{zh ? '仅退出全屏' : 'Leave fullscreen'}</option><option value="exit-only">{zh ? '退出应用' : 'Exit application'}</option>
      <option value="unfullscreen-or-exit">{zh ? '先退出全屏，再退出应用' : 'Leave fullscreen, then exit'}</option><option value="nothing">{zh ? '无操作' : 'Do nothing'}</option>
    </select></label>
  </>;
}
