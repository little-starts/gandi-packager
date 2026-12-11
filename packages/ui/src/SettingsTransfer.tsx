import {useEffect, useState} from 'react';
import {Field, FileButton, Group} from './controls';

export function SettingsTransfer({locale, disabled, serialize, onImport, onError}: {
  locale: 'zh' | 'en'; disabled: boolean; serialize(): string;
  onImport(file: File): void; onError(message: string): void;
}) {
  const [download, setDownload] = useState('');
  useEffect(() => () => {if (download) URL.revokeObjectURL(download);}, [download]);
  const zh = locale === 'zh';
  return <Group title={zh ? '保存与恢复打包设置' : 'Save and restore settings'}
    hint={zh ? '保存运行、导出、图标和界面设置；恢复设置会替换当前配置。本地桌面组件 ZIP 需重新选择。' : 'Save runtime, export, icon and appearance settings. Restoring replaces the current configuration. Select local desktop ZIP files again.'}>
    <Field label={zh ? '导出设置' : 'Export settings'} hint={zh ? '下次换作品时直接套用这套设置' : 'Reuse this configuration with your next project'}>
      {download && <a className="gp-link" href={download} download="gandi-packager-settings.json">{zh ? '再次下载' : 'Download again'}</a>}
      <button type="button" className="gp-btn sm" disabled={disabled} onClick={() => {
        try {
          const text = serialize(), url = URL.createObjectURL(new Blob([text], {type: 'application/json'}));
          setDownload(url); onError('');
          const link = document.createElement('a'); link.href = url; link.download = 'gandi-packager-settings.json'; link.click();
        } catch (cause) {onError(String((cause as Error).message));}
      }}>{zh ? '导出设置' : 'Export settings'}</button>
    </Field>
    <Field label={zh ? '导入设置文件' : 'Import settings file'} hint={zh ? '不超过 6 MiB 的 JSON 文件' : 'A JSON file up to 6 MiB'}>
      <FileButton accept=".json,application/json" disabled={disabled} onFiles={([file]) => onImport(file)}>{zh ? '选择文件' : 'Choose file'}</FileButton>
    </Field>
  </Group>;
}
