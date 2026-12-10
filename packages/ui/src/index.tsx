import {WKWebViewOptions} from './WKWebViewOptions';
import {createWKWebViewTarget, wkwebviewTargetId, wkwebviewShellFromURL, wkwebviewShellFromZIP, maximumWKWebViewShellBytes, type WKWebViewShellLoader} from '@gandi-packager/core';
import {useEffect, useRef, useState} from 'react';
import {createPackager, defaultPlayerOptions, projectPlayerOptions, defaultPresentation, validatePresentation, type Presentation, type ExportTarget, type InspectedProject, type PackagerPlugin, type PlayerOptions, type PlayerOptionConstraints, type RuntimeAdapter, type ProjectSource} from '@gandi-packager/core';
import {createElectronTarget, electronDistributions, validateElectronSettings, type ElectronTargetDistribution, type ElectronSettings, type ElectronTargetOptions, type ProgressEvent} from '@gandi-packager/core';
import {DesktopOptions, desktopLabel} from './DesktopOptions';
import {createDesktopSource} from './desktop-source';
import {RuntimeOptions} from './RuntimeOptions';
import './style.css';
import {ApplicationIconInput,type SelectedIcon} from './ApplicationIconInput';
import {maximumSettingsBytes, type LegacySettingsPolicy} from '@gandi-packager/core';
import {SettingsTransfer} from './SettingsTransfer';
import {AudioOptions} from './AudioOptions';
import {LoadingScreenOptions} from './LoadingScreenOptions';
import {defaultLoadingScreen, type LoadingBrand, type LoadingScreenSettings} from '@gandi-packager/core';
import {CostumeOptions} from './CostumeOptions';
import {defaultCostumeSettings, type CostumeSettings} from '@gandi-packager/core';
import {VirtualControlOptions} from './VirtualControlOptions';
import {defaultVirtualControls, type VirtualControlsSettings} from '@gandi-packager/core';
import {defaultAudioSettings, type AudioSettings} from '@gandi-packager/core';
import {readAuthoringSettings, writeAuthoringSettings, type AuthoringExtension} from './authoring';
export type {AuthoringExtension} from './authoring';

const storedPreference=(key:string)=>{try{return localStorage.getItem(key);}catch{return null;}};
const savePreference=(key:string,value:string)=>{try{localStorage.setItem(key,value);}catch{/* Preferences must not prevent packaging when browser storage is denied. */}};

const labels = {
  zh: {intro: '把作品带到更多地方', subtitle: '从本地作品到可独立运行的网页。使用 Gandi 3，调整体验，然后导出。',
    import: '导入作品', configure: '配置', preview: '预览', export: '导出', file: '选择作品文件', drop: '拖入作品，或点击选择',
    support: '支持 Scratch / Gandi 项目文件', runtime: '运行时', runtimeURL: '运行时资源地址', title: '作品名称',
    width: '舞台宽度', height: '舞台高度', autoplay: '打开后自动运行', fps: '帧率', advanced: '运行设置',
    turbo: '加速模式', compiler: '启用编译器', interpolation: '运动插值', pen: '高质量画笔', limits: '可用设置取决于所选运行时。灰色设置不受支持。',
    build: '生成预览', download: '生成并下载', cancel: '取消', target: '导出格式', empty: '先导入一个作品',
    privacy: '本地文件在浏览器中处理', progress: '正在处理', success: '已生成', theme: '切换主题', ready: '准备就绪',
    scenes: '场景', assets: '资源', extensions: '扩展', note: '独立文件适合直接打开；ZIP 适合托管网站和包含额外资源的作品。'},
  en: {intro: 'Take your project further', subtitle: 'Turn a local project into a standalone experience. Run with Gandi 3, make it yours, and export.',
    import: 'Import', configure: 'Configure', preview: 'Preview', export: 'Export', file: 'Choose project file', drop: 'Drop a project, or choose a file',
    support: 'Scratch / Gandi project files', runtime: 'Runtime', runtimeURL: 'Runtime resource URL', title: 'Project title',
    width: 'Stage width', height: 'Stage height', autoplay: 'Start automatically', fps: 'Frame rate', advanced: 'Runtime settings',
    turbo: 'Turbo mode', compiler: 'Enable compiler', interpolation: 'Motion interpolation', pen: 'High-quality pen', limits: 'Available settings are provided by Gandi 3. Disabled settings are unsupported.',
    build: 'Build preview', download: 'Build and download', cancel: 'Cancel', target: 'Output format', empty: 'Import a project to start',
    privacy: 'Local files are processed in your browser', progress: 'Working', success: 'Created', theme: 'Toggle theme', ready: 'Ready',
    scenes: 'Scenes', assets: 'Assets', extensions: 'Extensions', note: 'A single HTML file can open directly. ZIP is suited to hosting and projects with additional resources.'}
};

export interface PackagerAppProps {
  /** Trusted installed native shell; never sourced from game or theme data. */
  wkwebviewShell?: WKWebViewShellLoader;
  exportTargets?: ExportTarget[];
  desktopDistributions?: readonly ElectronTargetDistribution[];
  /** Optional custom desktop target factory (e.g. to attach post-processing hooks). */
  createDesktopTarget?: (options: ElectronTargetOptions) => ExportTarget;
  brand?: string;
  runtime: RuntimeAdapter;
  plugins?: PackagerPlugin[];
  importPanel?: React.ReactNode;
  /** Trusted source integrations feed ordinary project bytes into the shared workflow. */
  renderImportPanel?: (context: {locale: 'zh' | 'en'; disabled: boolean; importProject(source: ProjectSource, title?: string, data?: unknown): Promise<void>}) => React.ReactNode;
  /** Integrations may render extra appearance sections (for example their own dialog previews). */
  renderAppearanceExtras?: (presentation: Presentation | undefined) => React.ReactNode;
  /** Trusted policy for migrating old authoring options, independent of the file. */
  legacySettings?: LegacySettingsPolicy;
  /** Optional trusted brand artwork/text for built-in intro screens. */
  loadingBrand?: LoadingBrand;
  authoring?: AuthoringExtension;
}

export function PackagerApp({wkwebviewShell, brand = 'Gandi Packager', runtime: installedRuntime, plugins = [], importPanel, renderImportPanel, exportTargets = [], desktopDistributions = electronDistributions, createDesktopTarget = createElectronTarget, renderAppearanceExtras, legacySettings, loadingBrand, authoring}: PackagerAppProps) {
  const [locale, setLocale] = useState<'zh' | 'en'>(() => storedPreference('bp-language') === 'en' ? 'en' : 'zh');
  const [theme, setTheme] = useState(() => storedPreference('bp-theme') || 'dark');
  const t = labels[locale];
  const [step, setStep] = useState(0);
  const [project, setProject] = useState<InspectedProject | null>(null);
  const [authoringState, setAuthoringState] = useState(() => authoring?.createState());
  const [filename, setFilename] = useState('');
  const runtime = installedRuntime.id;
  const [options, setOptions] = useState<PlayerOptions>({...defaultPlayerOptions});
  const [audio, setAudio] = useState<AudioSettings>({...defaultAudioSettings});
  const [loadingScreen, setLoadingScreen] = useState<LoadingScreenSettings>(structuredClone(defaultLoadingScreen));
  const [costumes, setCostumes] = useState<CostumeSettings>({...defaultCostumeSettings});
  const [virtualControls, setVirtualControls] = useState<VirtualControlsSettings>({...defaultVirtualControls});
  const [target, setTarget] = useState('html');
  const [desktopSettings, setDesktopSettings] = useState<ElectronSettings>({version:'1.0.0',windowMode:'window',windowControls:'default',escapeBehavior:'unfullscreen-only'});
  const [desktopFiles, setDesktopFiles] = useState<Record<string,File | undefined>>({});
  const [loadDesktop] = useState(() => createDesktopSource());
  const builtInDesktop = desktopDistributions.filter(item => !exportTargets.some(target => target.id === item.id));
  const selectedDesktop = builtInDesktop.find(item => item.id === target);
  const builtInWK = !exportTargets.some(item=>item.id===wkwebviewTargetId);
  const selectedWK = builtInWK && target===wkwebviewTargetId;
  const [wkShellFile,setWKShellFile]=useState<File>();
  const [loadWKShell]=useState(()=>wkwebviewShell || wkwebviewShellFromURL(new URL('./native/macos-wkwebview/',typeof document==='undefined'?'http://localhost/':document.baseURI).href));
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [warnings, setWarnings] = useState<string[]>([]);
  const [preview, setPreview] = useState('');
  const [artifact, setArtifact] = useState<{url:string;filename:string;size:number}>();
  const [presentation, setPresentation] = useState<Presentation>();
  const [icon,setIcon]=useState<SelectedIcon>();
  const [constraints, setConstraints] = useState<PlayerOptionConstraints>({});
  const [checkingRuntime, setCheckingRuntime] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => { document.documentElement.dataset.theme = theme; savePreference('bp-theme', theme); }, [theme]);
  useEffect(() => { savePreference('bp-language', locale); }, [locale]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  useEffect(() => () => {if (artifact) URL.revokeObjectURL(artifact.url);}, [artifact]);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    const pending = new AbortController();
    setConstraints({}); setCheckingRuntime(true);
    const describe = async () => {
      try {
        const manifest = await installedRuntime.describe?.(pending.signal);
        if (pending.signal.aborted) return;
        const allowed = {...manifest?.playerOptions};
        if (!manifest?.capabilities.includes('packaged-runtime')) allowed.packagedRuntime=[false];
        if (!manifest?.capabilities.includes('player-stage-dom')) allowed.playerStageCompatibility=[false];
        if (!manifest?.capabilities.includes('execution-options')) {
          allowed.warpTimer = [false]; allowed.fencing = [false]; allowed.maxClones = [300];
        }
        if (!manifest?.capabilities.includes('costume-texture-limit')) allowed.maxTextureDimension = [2048];
        setConstraints(allowed);
        setOptions(current => {
          const next = {...current};
          for (const key of Object.keys(allowed) as (keyof PlayerOptions)[]) {
            const values = allowed[key] as (string | number | boolean)[];
            if (values?.length && !values.includes(current[key])) Object.assign(next, {[key]: values[0]});
          }
          return next;
        });
      } catch (cause) {if (!pending.signal.aborted) setError(String((cause as Error).message));}
      finally {if (!pending.signal.aborted) setCheckingRuntime(false);}
    };
    void describe();
    return () => pending.abort();
  }, [installedRuntime, project]);
  const engine = () => createPackager({runtimes: [installedRuntime], plugins: [...plugins, ...(authoring?.plugins?.(authoringState) || [])], targets: [...exportTargets, ...(builtInWK?[createWKWebViewTarget({settings:desktopSettings,loadShell:async context=>{
    if(!wkShellFile)return loadWKShell(context);
    if(wkShellFile.size>maximumWKWebViewShellBytes)throw new Error('WKWebView shell ZIP exceeds 64 MiB.');
    return wkwebviewShellFromZIP(new Uint8Array(await wkShellFile.arrayBuffer()),context);
  }})]:[]), ...builtInDesktop.map(distribution => {
    const targetOptions: ElectronTargetOptions = {
      distribution, settings: desktopSettings,
      fetchBinary: (item, context) => loadDesktop(item, context, desktopFiles[item.id])
    };
    return authoring?.createDesktopTarget ? authoring.createDesktopTarget(targetOptions, authoringState) : createDesktopTarget(targetOptions);
  })]});
  const update = <K extends keyof PlayerOptions>(key: K, value: PlayerOptions[K]) => { setOptions(current => ({...current, [key]: value})); setPreview(''); };
  const showProgress = (event: ProgressEvent) => {
    if (event.message === 'convert-audio') {
      setStatus(`${locale === 'zh' ? '正在转换声音' : 'Converting sounds'} · ${event.completed}/${event.total}`);
    } else if (event.message === 'convert-costumes') {
      setStatus(`${locale === 'zh' ? '正在转换造型' : 'Baking costumes'} · ${event.completed}/${event.total}`);
    } else if (event.message === 'extract-project' || event.message === 'archive-project') {
      setStatus(event.message === 'extract-project' ? (locale === 'zh' ? '正在读取作品…' : 'Reading project…') : (locale === 'zh' ? '正在整理作品…' : 'Preparing project archive…'));
    } else if (event.message === 'fetch-extensions') {
      setStatus(`${locale === 'zh' ? '正在收集扩展资源' : 'Collecting extension resources'} · ${event.completed}${event.total ? ` / ${event.total}` : ''}`);
    } else if (event.phase === 'desktop-download') {
      const size = (value:number) => (value / 1048576).toFixed(1);
      setStatus(`${locale === 'zh' ? '下载桌面组件' : 'Downloading desktop runtime'} · ${size(event.completed)}${event.total ? ` / ${size(event.total)}` : ''} MB`);
    } else if (event.message === 'compress-desktop' || event.message === 'extract-desktop') {
      setStatus(event.message === 'compress-desktop' ? (locale === 'zh' ? '正在压缩应用…' : 'Compressing application…') : (locale === 'zh' ? '正在解压桌面组件…' : 'Extracting desktop runtime…'));
    } else setStatus(`${t.progress} · ${event.phase} ${event.completed}/${event.total}`);
  };
  const importProject = async (source: File | ProjectSource, title?: string, data?: unknown) => {
    setError(''); setBusy(true); setPreview(''); setWarnings([]); setArtifact(undefined);
    controller.current?.abort(); const pending = new AbortController(); controller.current = pending;
    try {
      const nextAuthoringState = authoring?.projectImported ? authoring.projectImported(data, authoringState) : authoringState;
      const inspected = await engine().inspect(source, {signal: pending.signal, onProgress:event=>{
        if(controller.current===pending && !pending.signal.aborted)showProgress(event);
      }});
      pending.signal.throwIfAborted();
      if(controller.current!==pending)return;
      setProject(inspected); setFilename(source.name);
      setAuthoringState(nextAuthoringState);
      setOptions(projectPlayerOptions(inspected.json, title || source.name.replace(/\.[^.]+$/, '')));
      setStatus(t.ready); setStep(1);
    } catch (cause) {
      if (controller.current !== pending) return;
      if (pending.signal.aborted || (cause as Error).name === 'AbortError') setStatus(locale === 'zh' ? '已取消' : 'Cancelled');
      else setError(String((cause as Error).message));
    } finally { if (controller.current === pending) setBusy(false); }
  };
  const loadFile = (file: File) => importProject(file);
  const settingsConstraints = () => ({targets: ['html', 'zip', 'zip-one-asset', ...(builtInWK?[wkwebviewTargetId]:[]), ...builtInDesktop.map(item => item.id), ...exportTargets.map(item => item.id)], player: constraints, legacy: legacySettings});
  const restoreSettings = async (file: File) => {
    const pending = new AbortController(); controller.current?.abort(); controller.current = pending;
    setBusy(true); setError('');
    try {
      if (file.size > maximumSettingsBytes) throw Error(locale === 'zh' ? '设置文件不能超过 6 MiB。' : 'Settings file exceeds 6 MiB.');
      const text = await file.text(); pending.signal.throwIfAborted();
      const restored = readAuthoringSettings(text, settingsConstraints(), authoring);
      const {settings} = restored;
      if (controller.current !== pending) return;
      setOptions(settings.player); setDesktopSettings(settings.desktop); setTarget(settings.target);
      setAudio(settings.audio || {...defaultAudioSettings});
      setLoadingScreen(settings.loadingScreen || structuredClone(defaultLoadingScreen));
      setCostumes(settings.costumes || {...defaultCostumeSettings});
      setVirtualControls(settings.virtualControls || {...defaultVirtualControls});
      setPresentation(settings.presentation); setIcon(settings.icon); setDesktopFiles({});
      setAuthoringState(restored.state);
      setPreview(''); setArtifact(undefined); setWarnings([]);
      setStatus(locale === 'zh' ? '已恢复打包设置' : 'Packaging settings restored');
    } catch (cause) {
      if (controller.current !== pending) return;
      if (pending.signal.aborted) setStatus(locale === 'zh' ? '已取消' : 'Cancelled');
      else if (locale === 'zh' && (cause as {code?: string}).code === 'UNSUPPORTED_LEGACY_OPTION') {
        const names = (cause as {details?: {options?: string[]}}).details?.options;
        setError(`旧版设置包含尚未支持的选项${names?.length ? '：' + names.join('、') : ''}。当前配置已保留。`);
      }
      else setError(String((cause as Error).message));
    } finally {if (controller.current === pending) setBusy(false);}
  };
  const build = async (forPreview: boolean) => {
    if (!project) return;
    setError(''); setBusy(true); setWarnings([]);
    if (!forPreview) setArtifact(undefined);
    const pending = new AbortController(); controller.current = pending;
    try {
      if (!forPreview && (selectedDesktop || selectedWK)) validateElectronSettings({...desktopSettings,packageName:desktopSettings.packageName || options.title});
      const api = engine();
      const task = {signal: pending.signal, onProgress: (event: ProgressEvent) => {
        if(controller.current===pending && !pending.signal.aborted)showProgress(event);
      }};
      const prepared = await api.prepare(project, {...task, resolveAsset: authoring?.resolveAsset, runtime, player: options, presentation, icon: icon?.data, audio, costumes, virtualControls, loadingScreen, loadingBrand});
      const result = await api.export(prepared, forPreview ? 'html' : target, task);
      pending.signal.throwIfAborted();
      if(controller.current!==pending)return;
      const url = URL.createObjectURL(new Blob([new Uint8Array(result.data).buffer], {type: result.type}));
      setWarnings(result.warnings);
      if (forPreview) setPreview(url);
      else {
        setArtifact({url,filename:result.filename,size:result.data.length});
        const link = document.createElement('a'); link.href = url; link.download = result.filename; link.click();
      }
      const baked = result.costumeConversion;
      const bakeResult = baked ? (locale === 'zh' ? ` · 造型：已转换 ${baked.converted}，保留 ${baked.retained}` : ` · Costumes: ${baked.converted} baked, ${baked.retained} retained`) : '';
      setStatus(`${t.success} · ${(result.data.length / 1048576).toFixed(1)} MB${bakeResult}`);
    } catch (cause) {
      if(controller.current!==pending)return;
      if (pending.signal.aborted || (cause as Error).name === 'AbortError') setStatus(locale === 'zh' ? '已取消' : 'Cancelled');
      else {
        setStatus(locale === 'zh' ? '生成失败' : 'Export failed');
        const code = (cause as {code?:string}).code;
        if (locale === 'zh' && code === 'DESKTOP_DOWNLOAD') setError('桌面组件下载失败。请展开“桌面安装包来源”，选择对应版本和平台的官方 Electron ZIP。');
        else if (locale === 'zh' && code === 'DESKTOP_INTEGRITY') setError('Electron 安装包校验失败，请检查所选 ZIP 的版本和平台是否匹配。');
        else setError(String((cause as Error).message));
      }
    } finally { if(controller.current===pending)setBusy(false); }
  };
  const steps = [t.import, t.configure, t.preview, t.export];
  return <div className="app-shell">
    <header className="app-header"><a href="#" className="brand"><span className="brand-mark">B</span>{brand}<span className="version">0.1</span></a>
      <div className="header-actions"><button onClick={() => setLocale(locale === 'zh' ? 'en' : 'zh')}>{locale === 'zh' ? 'EN' : '中文'}</button><button onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label={t.theme}>{theme === 'dark' ? '☀' : '☾'}</button></div></header>
    <main className="workspace"><div className="intro"><p className="eyebrow">CREATE · PACKAGE · PLAY</p><h1>{t.intro}</h1><p>{t.subtitle}</p></div>
      <nav className="steps" aria-label="Workflow">{steps.map((label, index) => <button key={label} disabled={busy || (index > 0 && !project)} className={step === index ? 'active' : ''} onClick={() => setStep(index)}><span>{index + 1}</span>{label}</button>)}</nav>
      <div className="work-grid"><section className="panel">
        <div className="panel-heading"><h2>{steps[step]}</h2><span className="step-count">0{step + 1} / 04</span></div>
        {step === 0 && <><button className="dropzone" disabled={busy} onClick={() => fileInput.current?.click()} onDragOver={event => event.preventDefault()} onDrop={event => {event.preventDefault(); const file = event.dataTransfer.files[0]; if (file && !busy) void loadFile(file);}}>
          <span className="drop-icon">↥</span><strong>{t.drop}</strong><span>{t.support}</span><span className="file-tag">.sb3 &nbsp; .sb2 &nbsp; .sb &nbsp; .json</span></button>
          <input ref={fileInput} type="file" accept=".sb3,.sb2,.sb,.json" aria-label={t.file} hidden onChange={event => {const file = event.target.files?.[0]; if (file) void loadFile(file);}}/>{importPanel}{renderImportPanel?.({locale, disabled: busy, importProject})}<p className="hint">◉ &nbsp;{t.privacy}</p></>}
        {step === 1 && <fieldset className="form configuration-options" disabled={busy || checkingRuntime}><label>{t.title}<input value={options.title} onChange={event => update('title', event.target.value)}/></label>
          <ApplicationIconInput locale={locale} disabled={busy} value={icon} onError={setError} onChange={value=>{setIcon(value);setPreview('');setArtifact(undefined);}}/>
          <div className="field-row">{(['width', 'height', 'framerate'] as const).map(key => <label key={key}>{key === 'framerate' ? t.fps : t[key]}{constraints[key] ? <select disabled={constraints[key]!.length === 1} value={options[key]} onChange={event => update(key, Number(event.target.value))}>{constraints[key]!.map(value => <option key={value} value={value}>{value}</option>)}</select> : <input type="number" min={key === 'framerate' ? 0 : 1} max={key === 'framerate' ? 240 : 4096} value={options[key]} onChange={event => update(key, Number(event.target.value))}/>}</label>)}</div>
          <p className="hint">{locale === 'zh' ? '导入时自动读取作品保存的舞台尺寸等设置；文件未保存的设置使用默认值，仍可手动调整。' : 'Saved stage dimensions and compiled settings are read on import. Missing settings use defaults; you can adjust them here.'}</p>
          <label className="check"><input type="checkbox" checked={options.autoplay} onChange={event => update('autoplay', event.target.checked)}/>{t.autoplay}</label>
          <label>{locale === 'zh' ? '游戏界面组件包（JSON）' : 'Player UI package (JSON)'}<input type="file" accept=".json,application/json" onChange={async event => {
            const file = event.target.files?.[0]; if (!file) return;
            try {if (file.size > 65536) throw new Error('UI package exceeds 64 KiB.'); setPresentation(validatePresentation(JSON.parse(await file.text()))); setPreview(''); setError('');}
            catch (cause) {setError(String((cause as Error).message));}
            event.target.value = '';
          }}/></label>
          {presentation && <div>{presentation.name} <button onClick={() => {setPresentation(undefined); setPreview('');}}>{locale === 'zh' ? '恢复默认界面' : 'Reset appearance'}</button></div>}
          {renderAppearanceExtras?.(presentation)}
          <RuntimeOptions locale={locale} value={options} constraints={constraints} onChange={update}/>
          <AudioOptions locale={locale} value={audio} onChange={value => {setAudio(value); setPreview(''); setArtifact(undefined);}}/>
          <LoadingScreenOptions locale={locale} value={loadingScreen} onChange={value => {setLoadingScreen(value); setPreview(''); setArtifact(undefined);}}/>
          <CostumeOptions locale={locale} value={costumes} onChange={value => {setCostumes(value); setPreview(''); setArtifact(undefined);}}/>
          <VirtualControlOptions locale={locale} value={virtualControls} onChange={value => {setVirtualControls(value); setPreview(''); setArtifact(undefined);}}/>
          {project && authoring?.renderOptions?.({locale, disabled: busy || checkingRuntime, project, state: authoringState, onChange: value => {
            setAuthoringState(value); setPreview(''); setArtifact(undefined); setWarnings([]);
          }})}
          <SettingsTransfer locale={locale} disabled={busy || checkingRuntime} onImport={file => void restoreSettings(file)} onError={setError}
            serialize={() => writeAuthoringSettings({player: options, target, desktop: desktopSettings, presentation, icon, virtualControls, loadingScreen, ...(costumes.bake || costumes.scale !== 2 || costumes.preload ? {costumes} : {}), ...(audio.enabled || audio.sampleRate !== 48000 ? {audio} : {})}, authoringState, settingsConstraints(), authoring)}/>
          <div className="panel-footer"><button className="primary" onClick={() => setStep(2)}>{t.preview} →</button></div></fieldset>}
        {step === 2 && <><div className="preview-frame">{preview ? <iframe title={t.preview} src={preview} allow="autoplay; fullscreen"/> : <div className="preview-empty"><span>▷</span>{filename}</div>}</div><div className="panel-footer"><button className="primary" disabled={busy || checkingRuntime} onClick={() => void build(true)}>{t.build}</button><button disabled={busy} onClick={() => setStep(3)}>{t.export} →</button></div></>}
        {step === 3 && <fieldset className="form export-options" disabled={busy}><label>{t.target}<select value={target} onChange={event => {setTarget(event.target.value);}}><option value="html">HTML</option><option value="zip">ZIP</option><option value="zip-one-asset">ZIP · single project asset</option>{builtInDesktop.map(item => <option key={item.id} value={item.id}>{desktopLabel(item)}</option>)}{builtInWK&&<option value={wkwebviewTargetId}>macOS · WKWebView (Universal)</option>}{exportTargets.map(item => <option key={item.id} value={item.id}>{item.id}</option>)}</select></label>
          {selectedDesktop ? <DesktopOptions locale={locale} distribution={selectedDesktop} settings={desktopSettings} onChange={setDesktopSettings} locals={desktopFiles} onArchiveFile={(id,file) => setDesktopFiles(current => ({...current,[id]:file}))}/> : selectedWK ? <WKWebViewOptions locale={locale} settings={desktopSettings} onChange={setDesktopSettings} local={wkShellFile} onFile={setWKShellFile}/> : <p className="hint">{t.note}</p>}
          <div className="panel-footer"><button className="primary" disabled={busy || checkingRuntime} onClick={() => void build(false)}>{t.download} ↓</button></div></fieldset>}
        {busy && <button onClick={() => controller.current?.abort()}>{t.cancel}</button>}
        {error && <p role="alert" className="error">{error}</p>}{warnings.map(warning => <p className="warning" key={warning}>{warning}</p>)}
        {artifact && <a className="download-result" href={artifact.url} download={artifact.filename}>{locale === 'zh' ? '下载已生成文件' : 'Download generated file'} · {artifact.filename} · {(artifact.size/1048576).toFixed(1)} MB</a>}
        <p className="status" role="status">{status}</p>
      </section><aside className="summary panel"><p className="eyebrow">PROJECT</p><div className="project-symbol">◇</div><h3>{filename || t.empty}</h3>{project && <><div className="runtime-chip">{runtime || '—'}</div><dl><div><dt>{t.scenes}</dt><dd>{project.analysis.scenes}</dd></div><div><dt>{t.assets}</dt><dd>{project.analysis.assets.length}</dd></div><div><dt>{t.extensions}</dt><dd>{project.analysis.extensions.length}</dd></div></dl><p className="hint">{(project.original.length / 1048576).toFixed(2)} MB · {project.format.toUpperCase()}</p></>}<div className="summary-bottom">{t.privacy}</div></aside></div>
    </main><footer className="page-footer">{brand} <span>Built for your next creation.</span></footer>
  </div>;
}
