import type {ElectronSettings} from '@gandi-packager/core';
import {Field, Group, Segmented} from './controls';

export function DesktopWindowOptions({locale,settings,onChange}: {
  locale:'zh'|'en'; settings:ElectronSettings; onChange:(settings:ElectronSettings)=>void;
}) {
  const zh=locale==='zh';
  return <>
    <Group title={zh ? '应用' : 'Application'}>
      <Field label={zh ? '应用文件名' : 'Application filename'} hint={zh ? '留空使用作品名' : 'Defaults to the project title'}>
        <input className="gp-field wide" maxLength={120} aria-label={zh ? '应用文件名（留空使用作品名）' : 'Application filename (defaults to project title)'} value={settings.packageName || ''} onChange={event => onChange({...settings,packageName:event.target.value})}/>
      </Field>
      <Field label={zh ? '应用版本' : 'Application version'}>
        <input className="gp-field num" placeholder="1.0.0" aria-label={zh ? '应用版本' : 'Application version'} value={settings.version || ''} onChange={event => onChange({...settings,version:event.target.value})}/>
      </Field>
      <Field label={zh ? '应用版本号（version code）' : 'Application version code'} hint={zh ? '每次发布更新时填写更大的正整数，例如 1、2、3。更新服务按此编号判断新旧版本。' : 'Use a larger positive integer for each release, such as 1, 2, 3. The update service compares this code to determine release order.'}>
        <input className="gp-field num" type="number" min={1} max={Number.MAX_SAFE_INTEGER} step={1} aria-label={zh ? '应用版本号' : 'Version code'} value={settings.versionCode ?? 1} onChange={event => onChange({...settings,versionCode:event.target.valueAsNumber})}/>
      </Field>
    </Group>
    <Group title={zh ? '窗口' : 'Window'}>
      <Field label={zh ? '启动窗口' : 'Launch window'}>
        <Segmented label={zh ? '启动窗口' : 'Launch window'} value={settings.windowMode || 'window'} onChange={windowMode => onChange({...settings,windowMode})}
          options={[['window', zh ? '普通窗口' : 'Normal'], ['maximize', zh ? '最大化' : 'Maximized'], ['fullscreen', zh ? '全屏' : 'Fullscreen']] as const}/>
      </Field>
      <Field label={zh ? '窗口边框' : 'Window frame'}>
        <Segmented label={zh ? '窗口边框' : 'Window frame'} value={settings.windowControls || 'default'} onChange={windowControls => onChange({...settings,windowControls})}
          options={[['default', zh ? '系统边框' : 'System frame'], ['frameless', zh ? '无边框' : 'Frameless']] as const}/>
      </Field>
      <Field label={zh ? '按 Esc 时' : 'Escape key'}>
        <select className="gp-field" aria-label={zh ? '按 Esc 时' : 'Escape key'} value={settings.escapeBehavior || 'unfullscreen-only'} onChange={event => onChange({...settings,escapeBehavior:event.target.value as ElectronSettings['escapeBehavior']})}>
          <option value="unfullscreen-only">{zh ? '仅退出全屏' : 'Leave fullscreen'}</option><option value="exit-only">{zh ? '退出应用' : 'Exit application'}</option>
          <option value="unfullscreen-or-exit">{zh ? '先退出全屏，再退出应用' : 'Leave fullscreen, then exit'}</option><option value="nothing">{zh ? '无操作' : 'Do nothing'}</option>
        </select>
      </Field>
    </Group>
  </>;
}
