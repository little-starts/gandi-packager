import type {ElectronSettings, IOSSettings} from '@gandi-packager/core';
import {Field, FileButton, Group, Segmented, Toggle} from './controls';

export function IOSOptions({embedded, locale, settings, onChange, desktop, onDesktopChange, local, onFile, templateURL, onTemplateURL, templateSha256, onTemplateSha256}: {
  embedded?: boolean;
  locale: 'zh' | 'en'; settings: IOSSettings; onChange(value: IOSSettings): void;
  desktop: ElectronSettings; onDesktopChange(value: ElectronSettings): void;
  /** Template ZIP chosen from disk; takes precedence over the URL. */
  local?: File; onFile(value?: File): void;
  templateURL: string; onTemplateURL(value: string): void;
  templateSha256: string; onTemplateSha256(value: string): void;
}) {
  const zh = locale === 'zh';
  return <div className="desktop-options">
    <p className="gp-note">{zh
      ? '导出的是未签名的 .ipa。安装到 iPhone / iPad 之前，需要你自己用 AltStore、SideStore、TrollStore、Xcode 或企业证书签名。本打包器不处理 Apple 签名、描述文件或上架分发。'
      : 'Exports an unsigned .ipa. Before installing on an iPhone or iPad, sign it yourself with AltStore, SideStore, TrollStore, Xcode or an enterprise certificate. This packager does not handle Apple signing, provisioning profiles or App Store distribution.'}</p>
    <Group title={zh ? '应用' : 'Application'}>
      <Field label={zh ? '应用名' : 'Application name'} hint={zh ? '留空使用作品名；主屏幕上显示作品标题' : 'Defaults to the project title; the home screen shows the project title'}>
        <input className="gp-field wide" maxLength={120} aria-label={zh ? '应用名' : 'Application name'} value={desktop.packageName || ''} onChange={event => onDesktopChange({...desktop, packageName: event.target.value})}/>
      </Field>
      <Field label="Bundle ID" hint={zh ? '形如 com.example.game。免费 Apple ID 签名时，部分工具会自动改写；留空按作品名自动生成' : 'Looks like com.example.game. Some free-account signing tools rewrite it; empty derives one from the title'}>
        <input className="gp-field wide" maxLength={155} spellCheck={false} placeholder="com.example.game" aria-label="Bundle ID" value={settings.bundleIdentifier || ''} onChange={event => onChange({...settings, bundleIdentifier: event.target.value.trim()})}/>
      </Field>
      <Field label={zh ? '版本' : 'Version'} hint={zh ? 'CFBundleShortVersionString，例如 1.2.3' : 'CFBundleShortVersionString, such as 1.2.3'}>
        <input className="gp-field num" placeholder="1.0.0" aria-label={zh ? '版本' : 'Version'} value={desktop.version || ''} onChange={event => onDesktopChange({...desktop, version: event.target.value})}/>
      </Field>
      <Field label={zh ? '构建号' : 'Build number'} hint={zh ? 'CFBundleVersion，每次更新填更大的正整数' : 'CFBundleVersion; use a larger positive integer for each update'}>
        <input className="gp-field num" type="number" min={1} max={2100000000} step={1} aria-label={zh ? '构建号' : 'Build number'} value={desktop.versionCode ?? 1} onChange={event => onDesktopChange({...desktop, versionCode: event.target.valueAsNumber})}/>
      </Field>
    </Group>
    <Group title={zh ? '屏幕' : 'Screen'}>
      <Field label={zh ? '屏幕方向' : 'Orientation'}>
        <Segmented label={zh ? '屏幕方向' : 'Orientation'} value={settings.orientation || 'unspecified'} onChange={orientation => onChange({...settings, orientation})}
          options={[['unspecified', zh ? '跟随系统' : 'Follow system'], ['landscape', zh ? '横屏' : 'Landscape'], ['portrait', zh ? '竖屏' : 'Portrait']] as const}/>
      </Field>
      <Toggle label={zh ? '全屏显示' : 'Fullscreen'} hint={zh ? '隐藏状态栏并自动隐藏主屏幕指示条；画面始终避开刘海和灵动岛' : 'Hides the status bar and auto-hides the home indicator; the stage always avoids the notch and Dynamic Island'}
        checked={settings.fullscreen !== false} onChange={fullscreen => onChange({...settings, fullscreen})}/>
    </Group>
    {!embedded && <Group title={zh ? 'iOS 模板来源' : 'iOS template source'}
      hint={zh
        ? '模板是在 GitHub Actions（macos-latest）上编译的未签名 WKWebView 外壳（gandi-packager-ios-template.zip）。可以选择本地下载好的模板 ZIP，或填写下载地址；填了 SHA-256 时只接受完全一致的模板。作品始终在本机处理，不会上传。'
        : 'The template is the unsigned WKWebView shell built on GitHub Actions (macos-latest), gandi-packager-ios-template.zip. Choose a downloaded template ZIP or enter its URL; with a SHA-256 only that exact template is accepted. Your project stays on this computer.'}>
      <Field label={zh ? '本地模板' : 'Local template'}>
        {local
          ? <><span className="gp-tag gp-filename" title={local.name}>{local.name}</span><button type="button" className="gp-btn sm ghost" onClick={() => onFile(undefined)}>{zh ? '改用下载地址' : 'Use URL instead'}</button></>
          : <span className="gp-tag blue">{zh ? '未选择' : 'None'}</span>}
        <FileButton accept=".zip,application/zip" onFiles={([file]) => onFile(file)}>{zh ? '选择模板 ZIP' : 'Choose template ZIP'}</FileButton>
      </Field>
      {!local && <Field label={zh ? '模板下载地址' : 'Template URL'} hint={zh ? '留空使用本打包器自带的模板' : 'Empty uses the template installed with this packager'}>
        <input className="gp-field wide" spellCheck={false} placeholder="./native/ios-template/gandi-packager-ios-template.zip" aria-label={zh ? '模板下载地址' : 'Template URL'}
          value={templateURL} onChange={event => onTemplateURL(event.target.value.trim())}/>
      </Field>}
      <Field label={zh ? '模板 SHA-256（可选）' : 'Template SHA-256 (optional)'} hint={zh ? '见 Actions 产物里的 .sha256 文件' : 'From the .sha256 file in the Actions artifact'}>
        <input className="gp-field wide" spellCheck={false} maxLength={64} placeholder="e3b0c442…" aria-label="SHA-256"
          value={templateSha256} onChange={event => onTemplateSha256(event.target.value.trim().toLowerCase())}/>
      </Field>
    </Group>}
    <p className="gp-note">{zh
      ? '需要 iOS 15 或更高版本。PNG / ICO 图标会自动生成 iPhone 与 iPad 所需尺寸。资源通过自定义协议在本地提供，不使用 file://，也不开本地端口。'
      : 'Requires iOS 15 or later. PNG/ICO icons are resized for iPhone and iPad. Resources are served locally through a custom URL scheme, without file:// or a local port.'}</p>
  </div>;
}
