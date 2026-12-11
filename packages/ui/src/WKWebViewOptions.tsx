import {macOSDependencyNotices,type ElectronSettings} from '@gandi-packager/core';
import {DesktopWindowOptions} from './DesktopWindowOptions';
import {Field,FileButton,Group,Notices} from './controls';

export function WKWebViewOptions({locale,settings,onChange,local,onFile}: {
  locale:'zh'|'en'; settings:ElectronSettings; onChange:(value:ElectronSettings)=>void; local?:File; onFile:(value?:File)=>void;
}) {
  const zh=locale==='zh';
  return <div className="desktop-options">
    <p className="gp-note">{zh?'使用 macOS 13 及以上系统的 WebKit，导出同时支持 Intel 与 Apple Silicon 的单个 .app。原 Gandi 播放器、询问框、监视器和右上角菜单保留。':'Uses system WebKit on macOS 13 or later. Exports one Universal .app with the original Gandi player, questions, monitors and corner menu.'}</p>
    <DesktopWindowOptions locale={locale} settings={settings} onChange={onChange}/>
    <Group title={zh?'WKWebView 原生壳来源':'WKWebView native shell source'}
      hint={zh?'默认使用本打包器安装的原生壳。也可选择从 Mac 构建或 CI 下载的壳 ZIP；这属于打包工具的可执行组件，不是作品主题上传。整个过程不会上传作品。':'Uses the shell installed with this packager, or a shell ZIP compiled on a Mac/downloaded from CI. This is an executable authoring component, separate from project theme uploads. Your project stays local.'}>
      <Field label={zh?'原生壳':'Native shell'}>
        {local
          ?<><span className="gp-tag gp-filename" title={local.name}>{local.name}</span><button type="button" className="gp-btn sm ghost" onClick={()=>onFile(undefined)}>{zh?'使用已安装的壳':'Use installed shell'}</button></>
          :<span className="gp-tag blue">{zh?'已安装的壳':'Installed shell'}</span>}
        <FileButton accept=".zip,application/zip" onFiles={([file])=>onFile(file)}>{zh?'选择壳 ZIP':'Choose shell ZIP'}</FileButton>
      </Field>
    </Group>
    <p className="gp-note">{zh?'在 Mac 上按包内说明本地签名后验收。PNG／ICO 图标自动转为多尺寸 ICNS。':'Follow the bundled instructions to sign locally and test on your Mac. PNG/ICO icons become multi-size ICNS.'}</p>
    <Notices title={zh?'macOS 打包组件许可':'macOS packaging license'} text={macOSDependencyNotices}/>
  </div>;
}
