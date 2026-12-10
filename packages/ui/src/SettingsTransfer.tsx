import {useEffect, useState} from 'react';

export function SettingsTransfer({locale, disabled, serialize, onImport, onError}: {
  locale: 'zh' | 'en'; disabled: boolean; serialize(): string;
  onImport(file: File): void; onError(message: string): void;
}) {
  const [download, setDownload] = useState('');
  useEffect(() => () => {if (download) URL.revokeObjectURL(download);}, [download]);
  const zh = locale === 'zh';
  return <details className="settings-transfer"><summary>{zh ? '保存与恢复打包设置' : 'Save and restore settings'}</summary>
    <p className="hint">{zh ? '保存运行、导出、图标和界面设置；恢复设置会替换当前配置。本地桌面组件 ZIP 需重新选择。' : 'Save runtime, export, icon and appearance settings. Restoring replaces the current configuration. Select local desktop ZIP files again.'}</p>
    <label>{zh ? '导入设置文件' : 'Import settings file'}<input type="file" accept=".json,application/json" disabled={disabled} onChange={event => {
      const file = event.currentTarget.files?.[0]; event.currentTarget.value = '';
      if (file) onImport(file);
    }}/></label>
    <div className="settings-actions"><button type="button" disabled={disabled} onClick={() => {
      try {
        const text = serialize(), url = URL.createObjectURL(new Blob([text], {type: 'application/json'}));
        setDownload(url); onError('');
        const link = document.createElement('a'); link.href = url; link.download = 'gandi-packager-settings.json'; link.click();
      } catch (cause) {onError(String((cause as Error).message));}
    }}>{zh ? '导出设置' : 'Export settings'}</button>
      {download && <a className="settings-download" href={download} download="gandi-packager-settings.json">{zh ? '下载已保存的设置' : 'Download saved settings'}</a>}
    </div>
  </details>;
}
