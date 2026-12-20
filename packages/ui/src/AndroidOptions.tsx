import type {AndroidSettings, ElectronSettings} from '@gandi-packager/core';
import {generateAndroidSigningKey, type AndroidSigningKey} from '@gandi-packager/core';
import {useState} from 'react';
import {Field, FileButton, Group, Segmented, Toggle} from './controls';

export function AndroidOptions({signing, locale, settings, onChange, desktop, onDesktopChange}: {
  signing?: {key?: AndroidSigningKey; change(key?: AndroidSigningKey): void};
  locale: 'zh' | 'en'; settings: AndroidSettings; onChange(value: AndroidSettings): void;
  desktop: ElectronSettings; onDesktopChange(value: ElectronSettings): void;
}) {
  const zh = locale === 'zh';
  const [error, setError] = useState(false);
  return <div className="desktop-options">
    <Group title={zh ? '应用' : 'Application'}>
      <Field label={zh ? '应用文件名' : 'Application filename'} hint={zh ? '留空使用作品名' : 'Defaults to the project title'}>
        <input className="gp-field wide" maxLength={120} aria-label={zh ? '应用文件名' : 'Application filename'} value={desktop.packageName || ''} onChange={event => onDesktopChange({...desktop, packageName: event.target.value})}/>
      </Field>
      <Field label={zh ? '应用包名' : 'Application ID'} hint={zh ? '形如 com.example.game，发布后不要再改；留空会按作品名自动生成' : 'Looks like com.example.game. Keep it fixed once published; empty derives one from the title'}>
        <input className="gp-field wide" maxLength={150} spellCheck={false} placeholder="com.example.game" aria-label={zh ? '应用包名' : 'Application ID'} value={settings.packageName || ''} onChange={event => onChange({...settings, packageName: event.target.value.trim()})}/>
      </Field>
      <Field label={zh ? '应用版本' : 'Application version'} hint={zh ? '安卓只接受 1.2.3 这种三段数字' : 'Android accepts three numbers, such as 1.2.3'}>
        <input className="gp-field num" placeholder="1.0.0" aria-label={zh ? '应用版本' : 'Application version'} value={desktop.version || ''} onChange={event => onDesktopChange({...desktop, version: event.target.value})}/>
      </Field>
      <Field label={zh ? '应用版本号（version code）' : 'Application version code'} hint={zh ? '每次发布更新时填写更大的正整数，安卓按它判断能否覆盖安装' : 'Use a larger positive integer for each release; Android uses it to allow updates'}>
        <input className="gp-field num" type="number" min={1} max={2100000000} step={1} aria-label={zh ? '应用版本号' : 'Version code'} value={desktop.versionCode ?? 1} onChange={event => onDesktopChange({...desktop, versionCode: event.target.valueAsNumber})}/>
      </Field>
    </Group>
    <Group title={zh ? '屏幕' : 'Screen'}>
      <Field label={zh ? '屏幕方向' : 'Orientation'}>
        <Segmented label={zh ? '屏幕方向' : 'Orientation'} value={settings.orientation || 'unspecified'} onChange={orientation => onChange({...settings, orientation})}
          options={[['unspecified', zh ? '跟随系统' : 'Follow system'], ['landscape', zh ? '横屏' : 'Landscape'], ['portrait', zh ? '竖屏' : 'Portrait']] as const}/>
      </Field>
      <Toggle label={zh ? '全屏显示' : 'Fullscreen'} hint={zh ? '隐藏状态栏和导航栏' : 'Hides the status and navigation bars'} checked={settings.fullscreen !== false} onChange={fullscreen => onChange({...settings, fullscreen})}/>
    </Group>
    {signing ? <Group title={zh ? '本地签名' : 'Local signing'} hint={zh ? '默认每次导出使用临时密钥。需要覆盖更新时，请生成并妥善保管私钥文件，后续导入同一份。不要分享此文件。' : 'Exports use a temporary key by default. For updates, generate and keep the private key file, then import it again. Never share it.'}>
      <button type="button" className="gp-btn" onClick={async () => {
        try {
          const key = await generateAndroidSigningKey();
          const link = document.createElement('a');
          link.href = URL.createObjectURL(new Blob([JSON.stringify(key)], {type: 'application/json'}));
          link.download = 'android-private-key.json'; link.click();
          setTimeout(() => URL.revokeObjectURL(link.href), 60000);
          signing.change(key); setError(false);
        } catch {setError(true);}
      }}>{zh ? '生成并保存私钥' : 'Generate and save key'}</button>
      <FileButton accept=".json" onFiles={async ([file]) => {
        try {
          if (file.size > 65536) throw Error();
          const {privateKey, certificate} = JSON.parse(await file.text());
          if (typeof privateKey !== 'string' || !privateKey.includes('BEGIN PRIVATE KEY') || !certificate.startsWith('-----BEGIN CERTIFICATE-----')) throw Error();
          signing.change({privateKey, certificate}); setError(false);
        } catch {setError(true);}
      }}>{zh ? '导入私钥' : 'Import key'}</FileButton>
      {signing.key && <button type="button" className="gp-btn" onClick={() => signing.change()}>{zh ? '已载入 · 清除' : 'Loaded · Clear'}</button>}
      {error && <p role="alert">{zh ? '无法生成或读取私钥' : 'Unable to generate or read key'}</p>}
    </Group> : <p className="gp-note">{zh
      ? '由本机的 Android 工具链（JDK 17、Android SDK 35、Gradle 8.8）编译。没有配置签名时，每次会生成一把新的临时密钥，玩家更新前需要先卸载旧版。'
      : 'Compiled by the Android toolchain on this computer (JDK 17, Android SDK 35, Gradle 8.8). Without a signing key, each build gets a new throwaway key, so players must uninstall before updating.'}</p>}
  </div>;
}
