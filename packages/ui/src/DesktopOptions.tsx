import {DesktopWindowOptions} from './DesktopWindowOptions';
import {electronArchives, macOSDependencyNotices, type ElectronTargetDistribution, type ElectronSettings} from '@gandi-packager/core';
import {Field, FileButton, Group, Notices} from './controls';

export function desktopLabel(distribution: ElectronTargetDistribution) {
  const architecture = {ia32:'32-bit', x64:'64-bit', arm64:'ARM64', armv7l:'ARM32', universal:'Universal'}[distribution.architecture];
  return `${{win32:'Windows',linux:'Linux',darwin:'macOS'}[distribution.platform]} · ${distribution.platform==='darwin'?(distribution.architecture==='universal'?'Universal (Intel + Apple Silicon)':distribution.architecture==='arm64'?'Apple Silicon':'Intel'):architecture}`;
}
export function DesktopOptions({locale, distribution, settings, onChange, local, onFile, locals, onArchiveFile}: {
  locale:'zh'|'en'; distribution:ElectronTargetDistribution; settings:ElectronSettings;
  onChange:(settings:ElectronSettings)=>void; local?:File; onFile?:(file?:File)=>void;
  locals?:Record<string,File|undefined>; onArchiveFile?:(id:string,file?:File)=>void;
}) {
  const zh = locale === 'zh';
  const mac = distribution.platform==='darwin';
  return <div className="desktop-options">
    <DesktopWindowOptions locale={locale} settings={settings} onChange={onChange}/>
    <Group title={zh ? '桌面安装包来源' : 'Desktop runtime archive'}
      hint={zh ? '默认从 npmmirror 下载 Electron，并校验官方文件指纹。也可选择已下载的 ZIP；整个过程不会上传作品。' : 'Electron is downloaded from npmmirror and checked against its official checksum. You can also select a downloaded ZIP. Your project stays local.'}>
      {electronArchives(distribution).map(archive => {
        const selected = locals?.[archive.id] || (archive.id === distribution.id ? local : undefined);
        const select = (file?:File) => onArchiveFile ? onArchiveFile(archive.id,file) : onFile?.(file);
        return <Field key={archive.id} label={`Electron ${archive.version} · ${desktopLabel(archive)}`}
          hint={<a className="gp-link" href={archive.url} target="_blank" rel="noreferrer">{zh ? '下载对应的官方安装包' : 'Download the matching official archive'}</a>}>
          {selected
            ? <><span className="gp-tag gp-filename" title={selected.name}>{selected.name}</span><button type="button" className="gp-btn sm ghost" onClick={() => select(undefined)}>{zh ? '恢复自动下载' : 'Use automatic download'}</button></>
            : <span className="gp-tag blue">{zh ? '自动下载' : 'Automatic'}</span>}
          <FileButton accept=".zip,application/zip" onFiles={([file]) => select(file)}>{zh ? '选择本地 ZIP' : 'Choose local ZIP'}</FileButton>
        </Field>;
      })}
    </Group>
    <p className="gp-note">{mac
      ? (zh?'导出所选架构的 .app；在 Mac 上按包内说明本地签名后测试。PNG／ICO 图标自动生成 16–1024 像素的多尺寸 ICNS。':'Exports a .app for the selected architecture. Follow the included instructions to sign locally on your Mac before testing. PNG/ICO icons produce a multi-size ICNS from 16 to 1024 pixels.')
      : (zh ? '导出后解压 ZIP，运行其中的应用。账户等额外功能由集成方注入；默认导出不含任何集成。' : 'Extract the ZIP and launch the application. Accounts and other extras are injected by an integration; default exports include none.')}</p>
    {mac&&<Notices title={zh?'macOS 打包组件许可':'macOS packaging license'} text={macOSDependencyNotices}/>}
  </div>;
}
