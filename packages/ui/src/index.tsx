import {installWebViewCompat, throwIfAborted} from '@gandi-packager/core/runtime-helpers';
installWebViewCompat();
import {WKWebViewOptions} from './WKWebViewOptions';
import {createTauriTarget, tauriTargetId, tauriArm64TargetId, tauriMacTargetId, tauriLinuxTargetId, tauriLinuxArm64TargetId, type TauriTargetOptions} from '@gandi-packager/core';
import {createWKWebViewTarget, wkwebviewTargetId, wkwebviewShellFromURL, wkwebviewShellFromZIP, maximumWKWebViewShellBytes, type WKWebViewShellLoader} from '@gandi-packager/core';
import {useEffect, useRef, useState, type ReactNode} from 'react';
import {createPackager, defaultPlayerOptions, projectPlayerOptions, validatePresentation, type Presentation, type ExportTarget, type InspectedProject, type PackagerPlugin, type PlayerOptions, type PlayerOptionConstraints, type RuntimeAdapter, type ProjectSource} from '@gandi-packager/core';
import {createElectronTarget, electronDistributions, validateElectronSettings, type ElectronTargetDistribution, type ElectronTargetOptions, type ElectronSettings, type ProgressEvent} from '@gandi-packager/core';
import {createWebView2Target, createAndroidTarget, validateAndroidSettings, webview2TargetId, androidTargetId, type AndroidSettings, type NativeBuilder, type NativeTargetId} from '@gandi-packager/core';
import {AndroidOptions} from './AndroidOptions';
import {createTauriMobileTarget, type AndroidSigningKey} from '@gandi-packager/core';
import {IOSOptions} from './IOSOptions';
import {createIOSTarget, iosTargetId, iosTemplateFromURL, maximumIOSTemplateBytes, validateIOSSettings, type IOSSettings, type IOSTemplateLoader} from '@gandi-packager/core';
import {createNativeBuildClient, type NativeStatus} from './native-client';
import {DesktopOptions, desktopLabel} from './DesktopOptions';
import {DesktopWindowOptions} from './DesktopWindowOptions';
import {createDesktopSource} from './desktop-source';
import {RuntimeOptions} from './RuntimeOptions';
import {PrecompileOptions} from './PrecompileOptions';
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
import {Field, FileButton, Group, Toggle} from './controls';
import {GandiMark, Icon, type IconName} from './Icons';
import {androidStageImage, benchmarkImage} from './assets';
export type {AuthoringExtension} from './authoring';

const storedPreference=(key:string)=>{try{return localStorage.getItem(key);}catch{return null;}};
const savePreference=(key:string,value:string)=>{try{localStorage.setItem(key,value);}catch{/* Preferences must not prevent packaging when browser storage is denied. */}};
const megabytes = (bytes: number, digits = 1) => `${(bytes / 1048576).toFixed(digits)} MB`;

const labels = {
  zh: {
    heroBadge: '基于 Gandi 3 运行时', heroTitle: '把作品打包成', heroAccent: '能独立运行', heroTail: '的游戏',
    heroText: '上传 Scratch 或 Gandi 作品，调好舞台、加载画面和按键，导出成网页或 Windows、macOS、Linux 应用。全程在你的浏览器里完成。',
    heroChips: ['HTML · ZIP', 'Windows · macOS · Linux', '原生 Gandi 3 VM'], heroProof: '体积 −61% · 加载快 3 倍 · 2.4K 全屏流畅 12 倍',
    drop: '拖入作品，或点击上传', support: 'Scratch 3 / 2 / 1 与 Gandi 作品文件', file: '选择作品文件',
    privacy: '作品只在本机处理，不会上传到服务器', reading: '正在读取作品…',
    replace: '换一个', startSetup: '开始设置', scenes: '场景', targets: '角色与舞台', assets: '素材', extensions: '扩展',
    upload: '上传作品', configure: '设置', preview: '预览', export: '导出', step: '步骤',
    configureText: '导入时已读取作品保存的舞台尺寸等设置；文件未保存的项使用默认值，仍可手动调整。',
    tabs: {basic: '基本信息', runtime: '运行', loading: '加载画面', media: '声音与造型', controls: '虚拟按键', ui: '界面组件', extra: '更多选项', presets: '保存与恢复'},
    saveSettings: '保存 / 套用设置',
    project: '作品', stage: '舞台', title: '作品名称', titleHint: '网页标题、窗口标题和默认文件名都用它',
    width: '舞台宽度', height: '舞台高度', size: '舞台尺寸', fps: '帧率', fpsHint: '0 表示跟随显示器刷新率', pixels: '像素', custom: '自定义', customHint: '最大 4096',
    autoplay: '打开后自动运行', autoplayHint: '关闭时玩家要先点绿旗',
    uiPackage: '游戏界面组件包', uiPackageHint: '替换询问框、监视器和菜单的外观；JSON，不超过 64 KiB', defaultUI: '默认界面', chooseFile: '选择文件', resetUI: '恢复默认界面',
    previewText: '按当前设置生成一次网页版，和导出结果一致。', build: '生成预览', rebuild: '重新生成', notBuilt: '还没有生成预览', stale: '设置已改动，预览已过期', fresh: '预览已是最新',
    onPhone: '在手机上的样子', phoneText: '打包后的作品在安卓真机上运行的截图：竖屏时舞台居中，右上角是播放器菜单。',
    extensionsBundled: (n: number) => `${n} 个扩展会一起打进产物`, noExtensions: '作品没有使用扩展', offline: '可以离线运行',
    noCovers: '未设置封面', noCoversHint: '加载时只显示提示文字和进度条', coversSet: (n: number) => `已设置 ${n} 个封面`,
    exportText: '选一种格式下载。桌面应用会额外下载对应平台的 Electron 组件。',
    web: '网页', desktop: '桌面应用', other: '其他格式', recommended: '推荐', smaller: '体积更小',
    html: '单个文件，双击就能打开，也方便发给别人', zip: '适合托管到网站，以及有额外资源的作品', zipOne: '作品素材合成一个资源文件',
    electron: 'Electron 应用', macDesc: 'Electron 或系统 WebKit', architecture: '架构',
    winElectron: '自带浏览器内核，兼容性最好，体积较大', webview2: '单个 .exe，用系统自带的 WebView2，体积小', singleExe: '单文件',
    webview2Note: '导出一个 x64 的单文件 .exe，使用 Windows 自带的 Edge WebView2 运行时（Windows 11 已内置，Windows 10 可能需要安装）。由本机的 .NET Framework 编译器生成，不需要下载 Electron。',
    mobile: '手机', android: '安卓安装包，在本机用 Gradle 编译', ios: '未签名 .ipa，需自行签名（AltStore / SideStore / TrollStore / Xcode）', iosTag: '未签名',
    iosExporting: '正在生成未签名 .ipa…', iosLoading: '正在读取 iOS 模板…', nativeChecking: '正在检查本机构建工具…', nativeUnavailable: '本机暂时不能构建',
    nativeNoService: '需要用 pnpm dev 启动打包器，由本机构建服务编译。',
    androidSetup: '需要本机安装 JDK 17、Android SDK 35 和 Gradle 8.8，并设置 GANDI_ANDROID_HOME（或 JAVA_HOME、ANDROID_HOME、GANDI_GRADLE），然后重启 pnpm dev。',
    webview2Setup: '需要在 Windows 上运行，并装有 .NET Framework 4.x 编译器。',
    download: '生成并下载', cancel: '取消', working: '正在处理', success: '已生成', downloadAgain: '再次下载', failed: '生成失败', cancelled: '已取消',
    ready: '准备就绪', restored: '已恢复打包设置',
    whyLabel: '为什么更快', whyTitle: '直接用 Gandi 3 的虚拟机运行', whyText: '打出来的包里是原生 Gandi 3 VM，不经过兼容层。同一个作品，体积更小、启动更快，高分辨率全屏也能保持流畅。',
    facts: [['−61%', '产物体积'], ['3×', '加载速度'], ['12×', '2.4K 全屏帧率']] as const, benchAlt: 'Gandi Packager 与 TurboWarp Packager 的性能对比',
    performance: '性能', theme: '切换主题', language: 'EN', dismiss: '关闭', footer: '作品只在你的浏览器里处理', checking: '正在读取运行时能力…'
  },
  en: {
    heroBadge: 'Powered by the Gandi 3 runtime', heroTitle: 'Package your project as a', heroAccent: 'standalone', heroTail: ' game',
    heroText: 'Upload a Scratch or Gandi project, tune the stage, loading screen and controls, then export a web page or a Windows, macOS or Linux app. Everything happens in your browser.',
    heroChips: ['HTML · ZIP', 'Windows · macOS · Linux', 'Native Gandi 3 VM'], heroProof: '61% smaller · 3× faster loading · 12× smoother at 2.4K fullscreen',
    drop: 'Drop a project, or click to upload', support: 'Scratch 3 / 2 / 1 and Gandi project files', file: 'Choose project file',
    privacy: 'Your project is processed on this device and never uploaded', reading: 'Reading project…',
    replace: 'Replace', startSetup: 'Start setup', scenes: 'Scenes', targets: 'Sprites & stages', assets: 'Assets', extensions: 'Extensions',
    upload: 'Upload', configure: 'Configure', preview: 'Preview', export: 'Export', step: 'Step',
    configureText: 'Saved stage dimensions and other settings were read on import. Missing settings use defaults; adjust anything here.',
    tabs: {basic: 'Basics', runtime: 'Runtime', loading: 'Loading screen', media: 'Sound & costumes', controls: 'Touch controls', ui: 'Player UI', extra: 'More options', presets: 'Save & restore'},
    saveSettings: 'Save / apply settings',
    project: 'Project', stage: 'Stage', title: 'Project title', titleHint: 'Used for the page title, window title and default filename',
    width: 'Stage width', height: 'Stage height', size: 'Stage size', fps: 'Frame rate', fpsHint: '0 follows the display refresh rate', pixels: 'px', custom: 'Custom', customHint: 'Up to 4096',
    autoplay: 'Start automatically', autoplayHint: 'When off, players click the green flag to start',
    uiPackage: 'Player UI package', uiPackageHint: 'Restyles questions, monitors and menus; JSON up to 64 KiB', defaultUI: 'Default', chooseFile: 'Choose file', resetUI: 'Reset appearance',
    previewText: 'Builds the web version with the current settings, exactly as it will be exported.', build: 'Build preview', rebuild: 'Rebuild', notBuilt: 'No preview yet', stale: 'Settings changed; preview is out of date', fresh: 'Preview is up to date',
    onPhone: 'On a phone', phoneText: 'A packaged project running on an Android phone: the stage is centred in portrait, with the player menu at the top right.',
    extensionsBundled: (n: number) => `${n} extensions are bundled into the output`, noExtensions: 'The project uses no extensions', offline: 'Runs offline',
    noCovers: 'No covers set', noCoversHint: 'Loading shows only tips and the progress bar', coversSet: (n: number) => `${n} covers set`,
    exportText: 'Choose a format to download. Desktop apps also download the Electron runtime for that platform.',
    web: 'Web', desktop: 'Desktop apps', other: 'Other formats', recommended: 'Recommended', smaller: 'Smaller',
    html: 'A single file that opens directly and is easy to share', zip: 'For hosting on a website or projects with extra resources', zipOne: 'Project assets combined into one resource file',
    electron: 'Electron app', macDesc: 'Electron or system WebKit', architecture: 'Architecture',
    winElectron: 'Bundles its own browser engine; most compatible, larger download', webview2: 'One small .exe that uses the WebView2 built into Windows', singleExe: 'Single file',
    webview2Note: 'Exports one x64 .exe that runs on the Edge WebView2 runtime built into Windows 11 (Windows 10 may need to install it). Compiled by the .NET Framework compiler on this computer; no Electron download.',
    mobile: 'Mobile', android: 'An Android installer, compiled with Gradle on this computer', ios: 'Unsigned .ipa; sign it yourself (AltStore / SideStore / TrollStore / Xcode)', iosTag: 'Unsigned',
    iosExporting: 'Writing the unsigned .ipa…', iosLoading: 'Reading the iOS template…', nativeChecking: 'Checking build tools on this computer…', nativeUnavailable: 'This computer cannot build it yet',
    nativeNoService: 'Start the packager with pnpm dev so its local build service can compile this.',
    androidSetup: 'Install JDK 17, Android SDK 35 and Gradle 8.8, set GANDI_ANDROID_HOME (or JAVA_HOME, ANDROID_HOME and GANDI_GRADLE), then restart pnpm dev.',
    webview2Setup: 'Needs Windows with the .NET Framework 4.x compiler.',
    download: 'Build and download', cancel: 'Cancel', working: 'Working', success: 'Created', downloadAgain: 'Download again', failed: 'Export failed', cancelled: 'Cancelled',
    ready: 'Ready', restored: 'Packaging settings restored',
    whyLabel: 'Why it is faster', whyTitle: 'Runs directly on the Gandi 3 VM', whyText: 'Packages contain the native Gandi 3 VM with no compatibility layer. The same project is smaller, starts faster and stays smooth in high-resolution fullscreen.',
    facts: [['−61%', 'Output size'], ['3×', 'Loading speed'], ['12×', '2.4K fullscreen FPS']] as const, benchAlt: 'Gandi Packager compared with TurboWarp Packager',
    performance: 'Performance', theme: 'Toggle theme', language: '中文', dismiss: 'Dismiss', footer: 'Your project is processed in your browser', checking: 'Reading runtime capabilities…'
  }
};

export interface PackagerAppProps {
  /** Trusted installed native shell; never sourced from game or theme data. */
  wkwebviewShell?: WKWebViewShellLoader;
  tauriShell?: Pick<TauriTargetOptions, 'loadShell' | 'sha256'>;
  tauriMobileShells?: Partial<Record<'android' | 'ios', Pick<TauriTargetOptions, 'loadShell' | 'sha256'>>>;
  tauriArm64Shell?: Pick<TauriTargetOptions, 'loadShell' | 'sha256'>;
  tauriMacShell?: Pick<TauriTargetOptions, 'loadShell' | 'sha256'>;
  tauriLinuxShells?: Partial<Record<'x64' | 'arm64', Pick<TauriTargetOptions, 'loadShell' | 'sha256'>>>;
  /**
   * Trusted default iOS template archive (unsigned WKWebView shell built on macOS CI).
   * A loader, a URL, or false to hide the iOS target. Default: ./native/ios-template/gandi-packager-ios-template.zip.
   */
  iosTemplate?: IOSTemplateLoader | string | false;
  /** Pinned SHA-256 of the default iOS template archive. */
  iosTemplateSha256?: string;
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
  /** Every export must play an intro: hides the 'None' intro choice and rejects it from settings files. */
  requireIntro?: boolean;
  /**
   * Builds WebView2 .exe and Android APK files. These need a native compiler, so a browser
   * page cannot do it alone. Pass a builder, a URL of a local build service, or false to hide
   * them. Default: the packager dev server's own service at ./__native-build.
   */
  nativeBuilder?: NativeBuilder | string | false;
}

type Task = 'import' | 'settings' | 'preview' | 'export';
type Tab = 'basic' | 'runtime' | 'loading' | 'media' | 'controls' | 'ui' | 'extra' | 'presets';
type Platform = ElectronTargetDistribution['platform'];
const stagePresets = [[480, 360, '4 : 3'], [640, 360, '16 : 9'], [1280, 720, '16 : 9 HD']] as const;
const platformIcon: Record<Platform, IconName> = {win32: 'windows', darwin: 'apple', linux: 'linux'};
const platformName: Record<Platform, string> = {win32: 'Windows', darwin: 'macOS', linux: 'Linux'};
const archOrder: string[] = ['universal', 'x64', 'arm64', 'ia32', 'armv7l'];

function Brand({brand}: {brand: string}) {
  const split = brand.match(/^(.*\S)\s+(\S+)$/);
  return <span className="gp-brand-text">{split ? <>{split[1]} <em>{split[2]}</em></> : brand}</span>;
}

function FormatCard({active, disabled, icon, title, tag, detail, note, noteTitle, onSelect, children}: {
  active: boolean; disabled?: boolean; icon: IconName; title: string; tag?: string; detail: string; note?: string; noteTitle?: string; onSelect(): void; children?: ReactNode;
}) {
  const choose = () => {if (!disabled) onSelect();};
  return <div className={`gp-fmt${active ? ' is-on' : ''}${disabled ? ' is-off' : ''}`} role="radio" aria-checked={active} aria-disabled={disabled || undefined} tabIndex={disabled ? -1 : 0}
    onClick={event => {if (!(event.target as HTMLElement).closest('select')) choose();}}
    onKeyDown={event => {if ((event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget) {event.preventDefault(); choose();}}}>
    <span className="gp-fmt-ic"><Icon name={icon}/></span>
    <span className="gp-fmt-body"><b>{title}{tag && <span className="gp-tag blue">{tag}</span>}</b><span className="gp-fmt-d">{detail}</span>
      {note && <span className="gp-fmt-note" title={noteTitle}>{note}</span>}{children}</span>
  </div>;
}

export function PackagerApp({tauriMobileShells, tauriShell, tauriArm64Shell, tauriMacShell, tauriLinuxShells, wkwebviewShell, iosTemplate = './native/ios-template/gandi-packager-ios-template.zip', iosTemplateSha256 = '', brand = 'Gandi Packager', runtime: installedRuntime, plugins = [], importPanel, renderImportPanel, exportTargets = [], desktopDistributions = electronDistributions, createDesktopTarget = createElectronTarget, renderAppearanceExtras, legacySettings, loadingBrand, authoring, nativeBuilder = './__native-build', requireIntro = false}: PackagerAppProps) {
  const [locale, setLocale] = useState<'zh' | 'en'>(() => storedPreference('bp-language') === 'en' ? 'en' : 'zh');
  const [theme, setTheme] = useState(() => storedPreference('bp-theme') || 'dark');
  const t = labels[locale];
  const [tab, setTab] = useState<Tab>('basic');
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
  const [tauriIdentifier, setTauriIdentifier] = useState('');
  const [desktopSettings, setDesktopSettings] = useState<ElectronSettings>({version:'1.0.0',windowMode:'window',windowControls:'default',escapeBehavior:'unfullscreen-only'});
  const [desktopFiles, setDesktopFiles] = useState<Record<string,File | undefined>>({});
  const [androidSettings, setAndroidSettings] = useState<AndroidSettings>({packageName: '', orientation: 'unspecified', fullscreen: true});
  // Native targets need a trusted local compiler. Ask it once what it can build here.
  const [native] = useState(() => typeof nativeBuilder === 'string' ? createNativeBuildClient(new URL(nativeBuilder, typeof document === 'undefined' ? 'http://localhost/' : document.baseURI).href) : undefined);
  const [nativeStatus, setNativeStatus] = useState<NativeStatus[] | null>(() => typeof nativeBuilder === 'function'
    ? [{target: webview2TargetId, available: true}, {target: androidTargetId, available: true}] : nativeBuilder === false ? [] : null);
  const nativeBuild: NativeBuilder | undefined = typeof nativeBuilder === 'function' ? nativeBuilder : native?.build;
  const builtInNative = (id: NativeTargetId) => nativeBuilder !== false && !exportTargets.some(item => item.id === id);
  const nativeState = (id: NativeTargetId) => nativeStatus?.find(item => item.target === id);
  const selectedWebView2 = builtInNative(webview2TargetId) && target === webview2TargetId;
  const tauri = ([
    {id: tauriTargetId, platform: 'win32', architecture: 'x64', shell: tauriShell},
    {id: tauriArm64TargetId, platform: 'win32', architecture: 'arm64', shell: tauriArm64Shell},
    {id: tauriLinuxTargetId, platform: 'linux', architecture: 'x64', shell: tauriLinuxShells?.x64},
    {id: tauriLinuxArm64TargetId, platform: 'linux', architecture: 'arm64', shell: tauriLinuxShells?.arm64},
    {id: tauriMacTargetId, platform: 'darwin', architecture: 'universal', shell: tauriMacShell}
  ] as const).flatMap(({shell, ...item}) => shell && !exportTargets.some(custom => custom.id === item.id) ? [{...item, shell}] : []);
  const selectedTauri = tauri.find(item => item.id === target);
  const selectedMac = selectedTauri?.id === tauriMacTargetId;
  const selectedLinux = selectedTauri?.platform === 'linux';
  const [signingKey, setSigningKey] = useState<AndroidSigningKey>();
  const mobile = (['android', 'ios'] as const).flatMap(platform => {
    const shell = tauriMobileShells?.[platform], id = `tauri-${platform}-arm64`;
    return shell && !exportTargets.some(item => item.id === id) ? [{platform, id, shell}] : [];
  });
  const selectedMobile = mobile.find(item => item.id === target)?.platform;
  const selectedAndroid = selectedMobile === 'android' || builtInNative(androidTargetId) && target === androidTargetId;
  const [loadDesktop] = useState(() => createDesktopSource());
  const builtInDesktop = desktopDistributions.filter(item => !exportTargets.some(target => target.id === item.id));
  const selectedDesktop = builtInDesktop.find(item => item.id === target);
  const builtInWK = !exportTargets.some(item=>item.id===wkwebviewTargetId);
  const selectedWK = builtInWK && target===wkwebviewTargetId;
  const [wkShellFile,setWKShellFile]=useState<File>();
  const builtInIOS = iosTemplate !== false && !exportTargets.some(item => item.id === iosTargetId);
  const selectedIOS = selectedMobile === 'ios' || builtInIOS && target === iosTargetId;
  const [iosSettings, setIOSSettings] = useState<IOSSettings>({bundleIdentifier: '', orientation: 'unspecified', fullscreen: true});
  const [iosFile, setIOSFile] = useState<File>();
  const [iosURL, setIOSURL] = useState('');
  const [iosSha, setIOSSha] = useState(iosTemplateSha256);
  const [loadDefaultIOS] = useState(() => typeof iosTemplate === 'function' ? iosTemplate
    : typeof iosTemplate === 'string' ? iosTemplateFromURL(new URL(iosTemplate, typeof document === 'undefined' ? 'http://localhost/' : document.baseURI).href) : undefined);
  const [loadWKShell]=useState(()=>wkwebviewShell || wkwebviewShellFromURL(new URL('./native/macos-wkwebview/',typeof document==='undefined'?'http://localhost/':document.baseURI).href));
  const [task, setTask] = useState<Task | null>(null);
  const busy = task !== null;
  const [status, setStatus] = useState('');
  const [progress, setProgress] = useState<{completed: number; total: number} | null>(null);
  const [error, setError] = useState('');
  const [warnings, setWarnings] = useState<string[]>([]);
  const [preview, setPreview] = useState('');
  const [previewStale, setPreviewStale] = useState(false);
  const [artifact, setArtifact] = useState<{url:string;filename:string;size:number}>();
  const [presentation, setPresentation] = useState<Presentation>();
  const [icon,setIcon]=useState<SelectedIcon>();
  const [constraints, setConstraints] = useState<PlayerOptionConstraints>({});
  const [precompile, setPrecompile] = useState(false);
  const [supportsPrecompile, setSupportsPrecompile] = useState(false);
  const [checkingRuntime, setCheckingRuntime] = useState(false);
  const [section, setSection] = useState(0);
  const controller = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  useEffect(() => { document.documentElement.dataset.theme = theme; savePreference('bp-theme', theme); }, [theme]);
  useEffect(() => { savePreference('bp-language', locale); }, [locale]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  useEffect(() => () => {if (artifact) URL.revokeObjectURL(artifact.url);}, [artifact]);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (!native) return;
    const pending = new AbortController();
    void native.status(pending.signal).then(value => {if (!pending.signal.aborted) setNativeStatus(value || []);});
    return () => pending.abort();
  }, [native]);
  useEffect(() => {
    const pending = new AbortController();
    setConstraints({}); setSupportsPrecompile(false); setCheckingRuntime(true);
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
        setSupportsPrecompile(!!(manifest?.capabilities.includes('precompiled') && manifest.compiledRelease && manifest.tools?.compiler && (!manifest.playerOptions?.compiler || manifest.playerOptions.compiler.includes(true))));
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
  // The step bar follows whichever section is under the sticky header.
  useEffect(() => {
    if (!project || typeof window === 'undefined') return;
    const ids = ['gp-configure', 'gp-preview', 'gp-export'];
    const onScroll = () => {
      let current = 0;
      ids.forEach((id, index) => {const node = document.getElementById(id); if (node && node.getBoundingClientRect().top < 200) current = index;});
      setSection(current);
    };
    onScroll(); window.addEventListener('scroll', onScroll, {passive: true});
    return () => window.removeEventListener('scroll', onScroll);
  }, [project]);
  const engine = () => {
    const activePlugins = [...plugins, ...(authoring?.plugins?.(authoringState) || [])];
    return createPackager({runtimes: [installedRuntime], requireIntro, plugins: activePlugins, targets: [...exportTargets,
    ...tauri.map(({shell, architecture, platform}) => createTauriTarget({...shell, platform, architecture, identifier: tauriIdentifier, settings: desktopSettings, plugins: activePlugins})),
    ...mobile.map(({platform, shell}) => createTauriMobileTarget({...shell, platform, settings: desktopSettings, android: androidSettings, ios: iosSettings, signingKey, plugins: activePlugins})),
    ...(builtInWK?[createWKWebViewTarget({settings:desktopSettings,loadShell:async context=>{
    if(!wkShellFile)return loadWKShell(context);
    if(wkShellFile.size>maximumWKWebViewShellBytes)throw new Error('WKWebView shell ZIP exceeds 64 MiB.');
    return wkwebviewShellFromZIP(new Uint8Array(await wkShellFile.arrayBuffer()),context);
  }})]:[]), ...builtInDesktop.map(distribution => {
    const targetOptions: ElectronTargetOptions = {
      distribution, settings: desktopSettings,
      fetchBinary: (item, context) => loadDesktop(item, context, desktopFiles[item.id])
    };
    return authoring?.createDesktopTarget ? authoring.createDesktopTarget(targetOptions, authoringState) : createDesktopTarget(targetOptions);
  }), ...(nativeBuild && builtInNative(webview2TargetId) ? [createWebView2Target({desktop: desktopSettings, build: nativeBuild})] : []),
  ...(nativeBuild && builtInNative(androidTargetId) ? [createAndroidTarget({desktop: desktopSettings, android: androidSettings, build: nativeBuild})] : []),
  ...(builtInIOS ? [createIOSTarget({desktop: desktopSettings, ios: iosSettings, templateSha256: iosSha || undefined, loadTemplate: async context => {
    if (iosFile) {
      if (iosFile.size > maximumIOSTemplateBytes) throw new Error('iOS template ZIP exceeds 64 MiB.');
      return new Uint8Array(await iosFile.arrayBuffer());
    }
    if (iosURL) return iosTemplateFromURL(new URL(iosURL, document.baseURI).href)(context);
    if (!loadDefaultIOS) throw new Error('No iOS template is installed. Choose the template ZIP from the GitHub Actions build.');
    return loadDefaultIOS(context);
  }})] : [])]});
  };
  /** Any change to what gets packaged invalidates the preview and the last download. */
  const changed = () => {if (preview) setPreviewStale(true); setArtifact(undefined);};
  const update = <K extends keyof PlayerOptions>(key: K, value: PlayerOptions[K]) => { setOptions(current => ({...current, [key]: value})); changed(); };
  const showProgress = (event: ProgressEvent) => {
    setProgress(event.total > 0 ? {completed: event.completed, total: event.total} : null);
    if (event.message === 'convert-audio') {
      setStatus(`${locale === 'zh' ? '正在转换声音' : 'Converting sounds'} · ${event.completed}/${event.total}`);
    } else if (event.message === 'convert-costumes') {
      setStatus(`${locale === 'zh' ? '正在转换造型' : 'Baking costumes'} · ${event.completed}/${event.total}`);
    } else if (event.message === 'extract-project' || event.message === 'archive-project') {
      setStatus(event.message === 'extract-project' ? (locale === 'zh' ? '正在读取作品…' : 'Reading project…') : (locale === 'zh' ? '正在整理作品…' : 'Preparing project archive…'));
    } else if (event.message === 'fetch-extensions') {
      setStatus(`${locale === 'zh' ? '正在收集扩展资源' : 'Collecting extension resources'} · ${event.completed}${event.total ? ` / ${event.total}` : ''}`);
    } else if (event.phase === 'precompile') {
      setStatus(locale === 'zh' ? '正在预编译脚本…' : 'Precompiling scripts…');
    } else if (event.phase === 'desktop-download') {
      const size = (value:number) => (value / 1048576).toFixed(1);
      setStatus(`${locale === 'zh' ? '下载桌面组件' : 'Downloading desktop runtime'} · ${size(event.completed)}${event.total ? ` / ${size(event.total)}` : ''} MB`);
    } else if (event.message === 'compile-webview2' || event.message === 'compile-android') {
      setStatus(event.message === 'compile-webview2' ? (locale === 'zh' ? '正在本机编译 Windows 程序（WebView2）…' : 'Compiling the Windows app (WebView2) on this computer…') : (locale === 'zh' ? '正在本机用 Gradle 编译 APK，首次可能要几分钟…' : 'Compiling the APK with Gradle on this computer; the first build can take minutes…'));
    } else if (event.message === 'load-ios-template' || event.message === 'compress-ipa') {
      setStatus(event.message === 'load-ios-template' ? t.iosLoading : t.iosExporting);
    } else if (event.message === 'compress-desktop' || event.message === 'extract-desktop') {
      setStatus(event.message === 'compress-desktop' ? (locale === 'zh' ? '正在压缩应用…' : 'Compressing application…') : (locale === 'zh' ? '正在解压桌面组件…' : 'Extracting desktop runtime…'));
    } else setStatus(`${t.working} · ${event.phase} ${event.completed}/${event.total}`);
  };
  const begin = (kind: Task) => {
    controller.current?.abort(); const pending = new AbortController(); controller.current = pending;
    setTask(kind); setError(''); setProgress(null); setStatus(kind === 'import' ? t.reading : `${t.working}…`);
    return pending;
  };
  const finish = (pending: AbortController) => {if (controller.current === pending) {setTask(null); setProgress(null);}};
  const importProject = async (source: File | ProjectSource, title?: string, data?: unknown) => {
    const pending = begin('import');
    setWarnings([]);
    try {
      const nextAuthoringState = authoring?.projectImported ? authoring.projectImported(data, authoringState) : authoringState;
      const inspected = await engine().inspect(source, {signal: pending.signal, onProgress:event=>{
        if(controller.current===pending && !pending.signal.aborted)showProgress(event);
      }});
      throwIfAborted(pending.signal);
      if(controller.current!==pending)return;
      setProject(inspected); setFilename(source.name);
      setTauriIdentifier('');
      setAuthoringState(nextAuthoringState);
      setOptions(projectPlayerOptions(inspected.json, title || source.name.replace(/\.[^.]+$/, '')));
      setPreview(''); setPreviewStale(false); setArtifact(undefined);
      setStatus(t.ready);
    } catch (cause) {
      if (controller.current !== pending) return;
      if (pending.signal.aborted || (cause as Error).name === 'AbortError') setStatus(t.cancelled);
      else {setStatus(''); setError(String((cause as Error).message));}
    } finally { finish(pending); }
  };
  const loadFile = (file: File) => importProject(file);
  const settingsConstraints = () => ({targets: ['html', 'zip', 'zip-one-asset', ...mobile.map(item => item.id), ...tauri.map(item => item.id), ...(builtInWK?[wkwebviewTargetId]:[]), ...builtInDesktop.map(item => item.id), ...(builtInNative(webview2TargetId) ? [webview2TargetId] : []), ...(builtInNative(androidTargetId) ? [androidTargetId] : []), ...(builtInIOS ? [iosTargetId] : []), ...exportTargets.map(item => item.id)], player: constraints, precompile: supportsPrecompile, legacy: legacySettings});
  const restoreSettings = async (file: File) => {
    const pending = begin('settings');
    try {
      if (file.size > maximumSettingsBytes) throw Error(locale === 'zh' ? '设置文件不能超过 6 MiB。' : 'Settings file exceeds 6 MiB.');
      const text = await file.text(); throwIfAborted(pending.signal);
      const restored = readAuthoringSettings(text, settingsConstraints(), authoring);
      const {settings} = restored;
      if (controller.current !== pending) return;
      setOptions(settings.player); setDesktopSettings(settings.desktop); setTarget(settings.target);
      setTauriIdentifier(settings.tauriIdentifier ?? '');
      setAndroidSettings(settings.android || {packageName: '', orientation: 'unspecified', fullscreen: true});
      setIOSSettings(settings.ios || {bundleIdentifier: '', orientation: 'unspecified', fullscreen: true});
      setAudio(settings.audio || {...defaultAudioSettings});
      const restoredLoading = settings.loadingScreen || structuredClone(defaultLoadingScreen);
      // A settings file from a packager without this policy may ask for no intro; fall back to the default intro.
      setLoadingScreen(requireIntro && restoredLoading.intro === 'none' ? {...restoredLoading, intro: defaultLoadingScreen.intro} : restoredLoading);
      setCostumes(settings.costumes || {...defaultCostumeSettings});
      setVirtualControls(settings.virtualControls || {...defaultVirtualControls});
      setPrecompile(!!settings.precompile);
      setPresentation(settings.presentation); setIcon(settings.icon); setDesktopFiles({});
      setAuthoringState(restored.state);
      changed(); setWarnings([]);
      setStatus(t.restored);
    } catch (cause) {
      if (controller.current !== pending) return;
      setStatus('');
      if (pending.signal.aborted) setStatus(t.cancelled);
      else if (locale === 'zh' && (cause as {code?: string}).code === 'UNSUPPORTED_LEGACY_OPTION') {
        const names = (cause as {details?: {options?: string[]}}).details?.options;
        setError(`旧版设置包含尚未支持的选项${names?.length ? '：' + names.join('、') : ''}。当前配置已保留。`);
      }
      else setError(String((cause as Error).message));
    } finally {finish(pending);}
  };
  const build = async (forPreview: boolean) => {
    if (!project) return;
    const pending = begin(forPreview ? 'preview' : 'export');
    setWarnings([]);
    if (!forPreview) setArtifact(undefined);
    try {
      if (!forPreview && (selectedDesktop || selectedWK || selectedWebView2 || selectedTauri || selectedAndroid || selectedIOS)) validateElectronSettings({...desktopSettings,packageName:desktopSettings.packageName || options.title});
      if (!forPreview && selectedAndroid) validateAndroidSettings(androidSettings);
      if (!forPreview && selectedIOS) validateIOSSettings(iosSettings);
      const api = engine();
      const taskContext = {signal: pending.signal, onProgress: (event: ProgressEvent) => {
        if(controller.current===pending && !pending.signal.aborted)showProgress(event);
      }};
      const prepared = await api.prepare(project, {...taskContext, resolveAsset: authoring?.resolveAsset, runtime, precompile, player: options, presentation, icon: icon?.data, audio, costumes, virtualControls, loadingScreen, loadingBrand});
      const result = await api.export(prepared, forPreview ? 'html' : target, taskContext);
      throwIfAborted(pending.signal);
      if(controller.current!==pending)return;
      const url = URL.createObjectURL(new Blob([new Uint8Array(result.data).buffer], {type: result.type}));
      setWarnings(result.warnings);
      if (forPreview) {setPreview(url); setPreviewStale(false);}
      else {
        setArtifact({url,filename:result.filename,size:result.data.length});
        const link = document.createElement('a'); link.href = url; link.download = result.filename; link.click();
      }
      const baked = result.costumeConversion;
      const bakeResult = baked ? (locale === 'zh' ? ` · 造型：已转换 ${baked.converted}，保留 ${baked.retained}` : ` · Costumes: ${baked.converted} baked, ${baked.retained} retained`) : '';
      setStatus(`${t.success} · ${megabytes(result.data.length)}${bakeResult}`);
    } catch (cause) {
      if(controller.current!==pending)return;
      if (pending.signal.aborted || (cause as Error).name === 'AbortError') setStatus(t.cancelled);
      else {
        setStatus(t.failed);
        const code = (cause as {code?:string}).code;
        if (locale === 'zh' && code === 'DESKTOP_DOWNLOAD') setError('桌面组件下载失败。请在“桌面安装包来源”里选择对应版本和平台的官方 Electron ZIP。');
        else if (locale === 'zh' && code === 'IOS_TEMPLATE_DOWNLOAD') setError('iOS 模板下载失败。请在“iOS 模板来源”里选择从 GitHub Actions 下载的 gandi-packager-ios-template.zip。');
        else if (locale === 'zh' && code === 'IOS_TEMPLATE_INTEGRITY') setError('iOS 模板校验失败：SHA-256 与填写的值不一致，或模板文件已损坏。');
        else if (locale === 'zh' && code?.startsWith('IOS_TEMPLATE')) setError('所选文件不是可用的 iOS 模板，请使用本版本打包器对应的 GitHub Actions 产物。');
        else if (locale === 'zh' && code === 'IOS_SETTINGS') setError('iOS 设置无效：Bundle ID 形如 com.example.game，版本形如 1.2.3。');
        else if (locale === 'zh' && code === 'DESKTOP_INTEGRITY') setError('Electron 安装包校验失败，请检查所选 ZIP 的版本和平台是否匹配。');
        else setError(String((cause as Error).message));
      }
    } finally { finish(pending); }
  };

  const zh = locale === 'zh';
  const go = (id: string) => document.getElementById(id)?.scrollIntoView({behavior: 'smooth', block: 'start'});
  const pickFile = () => {if (!busy) fileInput.current?.click();};
  const percent = progress ? Math.min(100, Math.round(progress.completed / progress.total * 100)) : null;
  const sized = (key: 'width' | 'height') => constraints[key];
  const presetActive = !sized('width') && !sized('height') ? stagePresets.findIndex(([w, h]) => w === options.width && h === options.height) : -1;
  const setStage = (width: number, height: number) => {setOptions(current => ({...current, width, height})); changed();};

  // Desktop formats grouped by platform; one card per platform with an architecture picker.
  const platforms = (['win32', 'darwin', 'linux'] as const).map(platform => ({
    platform, wk: platform === 'darwin' && builtInWK,
    // Most common build first, so choosing a platform picks it.
    items: builtInDesktop.filter(item => item.platform === platform).sort((a, b) => archOrder.indexOf(a.architecture) - archOrder.indexOf(b.architecture))
  })).filter(group => group.items.length || group.wk);
  const archLabel = (item: ElectronTargetDistribution) => desktopLabel(item).replace(/^[^·]+·\s*/, '');
  const nativeCard = (id: NativeTargetId) => {
    const state = nativeState(id);
    // The service explains in English; show a localized hint and keep its detail as a tooltip.
    const hint = !state ? t.nativeNoService : id === androidTargetId ? t.androidSetup : t.webview2Setup;
    return {available: !!state?.available && !!nativeBuild, checking: nativeStatus === null, reason: hint, detail: state?.reason};
  };
  const targetLabel = (() => {
    if (target === 'html') return ['HTML', t.html];
    if (target === 'zip') return ['ZIP', t.zip];
    if (target === 'zip-one-asset') return [zh ? 'ZIP · 单资源' : 'ZIP · single asset', t.zipOne];
    if (selectedWK) return ['macOS · WKWebView', 'Universal (Intel + Apple Silicon)'];
    if (selectedWebView2) return ['Windows · WebView2', t.webview2];
    if (selectedMac) return ['macOS · Tauri 2', 'Universal · APP ZIP'];
    if (selectedLinux) return ['Linux · Tauri 2', `${selectedTauri.architecture} · ELF ZIP`];
    if (selectedTauri) return ['Windows · Tauri 2', `${selectedTauri.architecture} · EXE`];
    if (selectedMobile) return [selectedAndroid ? 'Android · Tauri 2' : 'iOS · Tauri 2', selectedAndroid ? 'ARM64 · APK' : t.ios];
    if (selectedAndroid) return ['Android', t.android];
    if (selectedIOS) return ['iOS · .ipa', t.ios];
    if (selectedDesktop) return [platformName[selectedDesktop.platform], `${t.electron} · ${archLabel(selectedDesktop)}`];
    return [target, ''];
  })();

  const tabs: [Tab, IconName][] = [['basic', 'info'], ['runtime', 'play'], ['loading', 'loading'], ['media', 'media'], ['controls', 'gamepad'], ['ui', 'layers'],
    ...(authoring?.renderOptions ? [['extra', 'puzzle'] as [Tab, IconName]] : []), ['presets', 'save']];
  const extensions = project?.analysis.extensions.length ?? 0;
  const covers = loadingScreen.placeholders.length;
  const defaultBrand = brand === 'Gandi Packager';

  return <div className={`gp-app${project ? ' has-project' : ''}`}>
    <header className="gp-top">
      <div className="gp-wrap gp-top-row">
        <a className="gp-brand" href="#" onClick={event => {event.preventDefault(); window.scrollTo({top: 0, behavior: 'smooth'});}}><GandiMark className="gp-mark"/><Brand brand={brand}/></a>
        <nav className="gp-links">
          <a href="#gp-why" onClick={event => {event.preventDefault(); go('gp-why');}}>{t.performance}</a>
          {defaultBrand && <><a href="https://github.com/little-starts/gandi-packager" target="_blank" rel="noreferrer">GitHub</a><a href="https://www.npmjs.com/package/@gandi-packager/core" target="_blank" rel="noreferrer">npm</a></>}
        </nav>
        <div className="gp-top-right">
          <button type="button" className="gp-icon-btn" onClick={() => setLocale(zh ? 'en' : 'zh')}><Icon name="globe"/><span className="gp-hide-sm">{t.language}</span></button>
          <button type="button" className="gp-icon-btn" aria-label={t.theme} onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}><Icon name={theme === 'dark' ? 'sun' : 'moon'}/></button>
        </div>
      </div>
      {project && <nav className="gp-stepbar" aria-label="Workflow"><div className="gp-wrap gp-stepbar-row">
        <button type="button" className="gp-step is-done" onClick={() => window.scrollTo({top: 0, behavior: 'smooth'})}><b>✓</b>{t.upload}</button>
        {[t.configure, t.preview, t.export].map((label, index) => <span key={label} className="gp-step-wrap"><span className="gp-step-line"/>
          <button type="button" className={`gp-step${index === section ? ' is-on' : index < section ? ' is-done' : ''}`} aria-current={index === section ? 'step' : undefined}
            onClick={() => go(['gp-configure', 'gp-preview', 'gp-export'][index])}><b>{index < section ? '✓' : index + 2}</b>{label}</button></span>)}
        <span className="gp-stepbar-file"><Icon name="check"/><strong title={filename}>{filename}</strong>{megabytes(project.original.length, 2)}</span>
      </div></nav>}
    </header>

    {error && <div className="gp-alerts" role="alert"><div className="gp-alert-card"><Icon name="warn"/><p>{error}</p>
      <button type="button" className="gp-icon-btn" aria-label={t.dismiss} onClick={() => setError('')}>×</button></div></div>}

    <main>
      <section className="gp-hero">
        <div className="gp-wrap gp-hero-grid">
          <div className="gp-hero-copy">
            <span className="gp-eyebrow"><GandiMark className="gp-mark sm"/>{t.heroBadge}</span>
            <h1>{t.heroTitle}{zh && <br/>}{!zh && ' '}<em>{t.heroAccent}</em>{t.heroTail}</h1>
            <p className="gp-lede">{t.heroText}</p>
            <div className="gp-chips">{t.heroChips.map((chip, index) => <span key={chip} className={`gp-chip c${index}`}>{chip}</span>)}</div>
            <p className="gp-proof"><i/>{t.heroProof}</p>
          </div>

          <div className="gp-upload">
            <input ref={fileInput} type="file" accept=".sb3,.sb2,.sb,.json" aria-label={t.file} hidden onChange={event => {const file = event.target.files?.[0]; event.target.value = ''; if (file) void loadFile(file);}}/>
            {project && task !== 'import' ? <div className="gp-project">
              <div className="gp-project-head">
                <span className="gp-project-ic">{icon ? <ProjectIcon icon={icon}/> : <GandiMark className="gp-mark"/>}</span>
                <div><strong title={filename}>{filename}</strong><span>{megabytes(project.original.length, 2)} · {project.format.toUpperCase()} · {runtime}</span></div>
              </div>
              <dl className="gp-stats">
                {([[t.scenes, project.analysis.scenes], [t.targets, project.analysis.targets], [t.assets, project.analysis.assets.length], [t.extensions, extensions]] as const)
                  .map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
              </dl>
              <div className="gp-project-actions">
                <button type="button" className="gp-btn-primary" onClick={() => go('gp-configure')}>{t.startSetup}</button>
                <button type="button" className="gp-btn" disabled={busy} onClick={pickFile}><Icon name="swap"/>{t.replace}</button>
              </div>
              {importPanel}{renderImportPanel?.({locale, disabled: busy, importProject})}
            </div> : <>
              <button type="button" className={`gp-drop${dragging ? ' is-over' : ''}`} disabled={busy} onClick={pickFile}
                onDragOver={event => {event.preventDefault(); setDragging(true);}} onDragLeave={() => setDragging(false)}
                onDrop={event => {event.preventDefault(); setDragging(false); const file = event.dataTransfer.files[0]; if (file && !busy) void loadFile(file);}}>
                <span className="gp-drop-ic"><Icon name="upload"/></span>
                {task === 'import' ? <>
                  <strong>{status || t.reading}</strong>
                  <span className="gp-track"><i style={{width: percent === null ? undefined : `${percent}%`}} className={percent === null ? 'is-indeterminate' : ''}/></span>
                </> : <>
                  <strong>{t.drop}</strong>
                  <span>{t.support}</span>
                  <span className="gp-exts">{['.sb3', '.sb2', '.sb', '.json'].map(ext => <span key={ext} className="gp-tag">{ext}</span>)}</span>
                </>}
              </button>
              {task === 'import' && <button type="button" className="gp-btn sm ghost gp-cancel-import" onClick={() => controller.current?.abort()}>{t.cancel}</button>}
              {importPanel}{renderImportPanel?.({locale, disabled: busy, importProject})}
              <p className="gp-upload-foot"><Icon name="lock"/>{t.privacy}</p>
            </>}
          </div>
        </div>
      </section>

      {project && <>
        <section className="gp-section gp-wrap" id="gp-configure">
          <div className="gp-sec-head">
            <div><div className="gp-sec-num">{t.step} 2</div><h2>{t.configure}</h2><p>{checkingRuntime ? t.checking : t.configureText}</p></div>
            <button type="button" className="gp-btn sm" onClick={() => setTab('presets')}><Icon name="save"/>{t.saveSettings}</button>
          </div>
          <div className="gp-card gp-settings">
            <nav className="gp-tabs" role="tablist" aria-label={t.configure}>
              {tabs.map(([id, iconName]) => <button key={id} type="button" role="tab" aria-selected={tab === id} className={`gp-tab${tab === id ? ' is-on' : ''}`} onClick={() => setTab(id)}><Icon name={iconName}/>{t.tabs[id]}</button>)}
            </nav>
            <fieldset className="gp-pane configuration-options" disabled={busy || checkingRuntime} role="tabpanel" aria-label={t.tabs[tab]}>
              {tab === 'basic' && <>
                <Group title={t.project}>
                  <Field label={t.title} hint={t.titleHint}><input className="gp-field wide" aria-label={t.title} value={options.title} onChange={event => update('title', event.target.value)}/></Field>
                  <ApplicationIconInput locale={locale} disabled={busy} value={icon} onError={setError} onChange={value=>{setIcon(value);changed();}}/>
                </Group>
                <Group title={t.stage}>
                  {!sized('width') && !sized('height') && <div className="gp-opts gp-opts-4" role="radiogroup" aria-label={t.size}>
                    {stagePresets.map(([w, h, name], index) => <button key={name} type="button" role="radio" aria-checked={presetActive === index} className={`gp-opt${presetActive === index ? ' is-on' : ''}`} onClick={() => setStage(w, h)}>
                      <b>{zh ? name.replace('HD', '高清') : name}</b><span>{w} × {h}</span></button>)}
                    <button type="button" role="radio" aria-checked={presetActive < 0} className={`gp-opt${presetActive < 0 ? ' is-on' : ''}`} onClick={() => document.getElementById('gp-stage-width')?.focus()}>
                      <b>{t.custom}</b><span>{presetActive < 0 ? `${options.width} × ${options.height}` : t.customHint}</span></button>
                  </div>}
                  <Field label={t.size}>
                    {(['width', 'height'] as const).map((key, index) => <span key={key} className="gp-pair">{index > 0 && <span className="gp-unit">×</span>}
                      {sized(key) ? <select className="gp-field" aria-label={t[key]} disabled={sized(key)!.length === 1} value={options[key]} onChange={event => update(key, Number(event.target.value))}>{sized(key)!.map(value => <option key={value} value={value}>{value}</option>)}</select>
                        : <input id={key === 'width' ? 'gp-stage-width' : undefined} className="gp-field num" type="number" min={1} max={4096} aria-label={t[key]} value={options[key]} onChange={event => update(key, Number(event.target.value))}/>}
                    </span>)}
                    <span className="gp-unit">{t.pixels}</span>
                  </Field>
                  <Field label={t.fps} hint={t.fpsHint}>
                    {constraints.framerate ? <select className="gp-field" aria-label={t.fps} disabled={constraints.framerate.length === 1} value={options.framerate} onChange={event => update('framerate', Number(event.target.value))}>{constraints.framerate.map(value => <option key={value} value={value}>{value}</option>)}</select>
                      : <input className="gp-field num" type="number" min={0} max={240} aria-label={t.fps} value={options.framerate} onChange={event => update('framerate', Number(event.target.value))}/>}
                    <span className="gp-unit">FPS</span>
                  </Field>
                  <Toggle label={t.autoplay} hint={t.autoplayHint} checked={options.autoplay} onChange={value => update('autoplay', value)}/>
                </Group>
              </>}
              {tab === 'runtime' && <><RuntimeOptions locale={locale} value={options} constraints={constraints} onChange={update}/>
                <PrecompileOptions locale={locale} value={precompile} supported={supportsPrecompile} compiled={!!project?.analysis.capabilities.includes('precompiled')} onChange={value => {setPrecompile(value); if (value) setOptions(current => ({...current, compiler: true})); setPreview(''); setArtifact(undefined);}}/></>}
              {tab === 'loading' && <LoadingScreenOptions locale={locale} value={loadingScreen} requireIntro={requireIntro} onChange={value => {setLoadingScreen(value); changed();}}/>}
              {tab === 'media' && <>
                <AudioOptions locale={locale} value={audio} onChange={value => {setAudio(value); changed();}}/>
                <CostumeOptions locale={locale} value={costumes} onChange={value => {setCostumes(value); changed();}}/>
              </>}
              {tab === 'controls' && <VirtualControlOptions locale={locale} value={virtualControls} onChange={value => {setVirtualControls(value); changed();}}/>}
              {tab === 'ui' && <>
                <Group title={zh ? '游戏界面' : 'Player interface'}>
                  <Field label={t.uiPackage} hint={t.uiPackageHint}>
                    <span className="gp-tag">{presentation ? presentation.name : t.defaultUI}</span>
                    {presentation && <button type="button" className="gp-btn sm ghost" onClick={() => {setPresentation(undefined); changed();}}>{t.resetUI}</button>}
                    <FileButton accept=".json,application/json" onFiles={async ([file]) => {
                      try {if (file.size > 65536) throw new Error('UI package exceeds 64 KiB.'); setPresentation(validatePresentation(JSON.parse(await file.text()))); changed(); setError('');}
                      catch (cause) {setError(String((cause as Error).message));}
                    }}>{t.chooseFile}</FileButton>
                  </Field>
                </Group>
                {renderAppearanceExtras?.(presentation)}
              </>}
              {tab === 'extra' && authoring?.renderOptions?.({locale, disabled: busy || checkingRuntime, project, state: authoringState, onChange: value => {
                setAuthoringState(value); changed(); setWarnings([]);
              }})}
              {tab === 'presets' && <SettingsTransfer locale={locale} disabled={busy || checkingRuntime} onImport={file => void restoreSettings(file)} onError={setError}
                serialize={() => writeAuthoringSettings({player: options, target, desktop: desktopSettings, ...(tauriIdentifier ? {tauriIdentifier} : {}), ...(precompile ? {precompile: true} : {}), ...(androidSettings.packageName || androidSettings.orientation !== 'unspecified' || androidSettings.fullscreen === false ? {android: androidSettings} : {}), ...(iosSettings.bundleIdentifier || iosSettings.orientation !== 'unspecified' || iosSettings.fullscreen === false ? {ios: iosSettings} : {}), presentation, icon, virtualControls, loadingScreen, ...(costumes.bake || costumes.scale !== 2 || costumes.preload ? {costumes} : {}), ...(audio.enabled || audio.sampleRate !== 48000 ? {audio} : {})}, authoringState, settingsConstraints(), authoring)}/>}
              {task === 'settings' || (status === t.restored && !busy) ? <p className="gp-status" role="status">{status}</p> : null}
            </fieldset>
          </div>
        </section>

        <section className="gp-section gp-wrap" id="gp-preview">
          <div className="gp-sec-head"><div><div className="gp-sec-num">{t.step} 3</div><h2>{t.preview}</h2><p>{t.previewText}</p></div></div>
          <div className="gp-preview">
            <div className="gp-card gp-stage-card">
              <div className="gp-stage-bar">
                <span className="gp-stage-meta">{options.width} × {options.height} · {preview ? (previewStale ? t.stale : t.fresh) : t.notBuilt}</span>
                {preview && <button type="button" className="gp-btn sm" disabled={busy || checkingRuntime} onClick={() => void build(true)}><Icon name="refresh"/>{t.rebuild}</button>}
              </div>
              <div className="gp-stage" style={{aspectRatio: `${options.width || 4} / ${options.height || 3}`}}>
                {preview && <iframe title={t.preview} src={preview} allow="autoplay; fullscreen"/>}
                {(!preview || task === 'preview') && <div className="gp-veil">
                  {task === 'preview' ? <>
                    <p>{status}</p>
                    <span className="gp-track"><i style={{width: percent === null ? undefined : `${percent}%`}} className={percent === null ? 'is-indeterminate' : ''}/></span>
                    <button type="button" className="gp-btn sm" onClick={() => controller.current?.abort()}>{t.cancel}</button>
                  </> : <>
                    <p>{t.notBuilt}</p>
                    <button type="button" className="gp-btn tint" disabled={busy || checkingRuntime} onClick={() => void build(true)}><Icon name="play"/>{t.build}</button>
                  </>}
                </div>}
              </div>
            </div>
            <div className="gp-card gp-phone">
              <h3>{t.onPhone}</h3>
              <div className="gp-phone-frame"><img src={androidStageImage} alt={t.phoneText}/></div>
              <p>{t.phoneText}</p>
              <div className="gp-checks">
                <div className="gp-check ok"><Icon name="check"/><div>{t.offline}<small>{extensions ? t.extensionsBundled(extensions) : t.noExtensions}</small></div></div>
                <div className={`gp-check ${covers ? 'ok' : 'warn'}`}><Icon name={covers ? 'check' : 'warn'}/><div>{covers ? t.coversSet(covers) : t.noCovers}{!covers && <small>{t.noCoversHint}</small>}</div></div>
              </div>
            </div>
          </div>
        </section>

        <section className="gp-section gp-wrap" id="gp-export">
          <div className="gp-sec-head"><div><div className="gp-sec-num">{t.step} 4</div><h2>{t.export}</h2><p>{t.exportText}</p></div></div>
          <fieldset className="gp-fieldset export-options" disabled={busy}>
            <h3 className="gp-group-title">{t.web}</h3>
            <div className="gp-fmts" role="radiogroup" aria-label={t.web}>
              <FormatCard active={target === 'html'} icon="html" title="HTML" tag={t.recommended} detail={t.html} onSelect={() => setTarget('html')}/>
              <FormatCard active={target === 'zip'} icon="zip" title="ZIP" detail={t.zip} onSelect={() => setTarget('zip')}/>
              <FormatCard active={target === 'zip-one-asset'} icon="zip" title={zh ? 'ZIP · 单资源' : 'ZIP · single asset'} detail={t.zipOne} onSelect={() => setTarget('zip-one-asset')}/>
            </div>
            {(platforms.length > 0 || builtInNative(webview2TargetId) || tauri.length > 0) && <>
              <h3 className="gp-group-title">{t.desktop}</h3>
              <div className="gp-fmts gp-fmts-2" role="radiogroup" aria-label={t.desktop}>
                {platforms.map(({platform, items, wk}) => {
                  const ids = [...items.map(item => item.id), ...(wk ? [wkwebviewTargetId] : [])];
                  const active = ids.includes(target);
                  const value = active ? target : ids[0];
                  const card = <FormatCard key={platform} active={active} icon={platformIcon[platform]} title={platform === 'win32' ? 'Windows · Electron' : platformName[platform]}
                    tag={active && target === wkwebviewTargetId ? t.smaller : undefined}
                    detail={platform === 'darwin' && wk ? t.macDesc : platform === 'win32' ? t.winElectron : t.electron} onSelect={() => setTarget(value)}>
                    {ids.length > 1 && <select className="gp-field gp-arch" aria-label={`${platformName[platform]} ${t.architecture}`} value={value} onChange={event => setTarget(event.target.value)}>
                      {items.map(item => <option key={item.id} value={item.id}>{archLabel(item)}</option>)}
                      {wk && <option value={wkwebviewTargetId}>WKWebView · Universal</option>}
                    </select>}
                  </FormatCard>;
                  // WebView2 sits right after Electron so the two Windows choices read side by side.
                  if (platform !== 'win32' || !builtInNative(webview2TargetId)) return card;
                  const native = nativeCard(webview2TargetId);
                  return [card, <FormatCard key="webview2" active={target === webview2TargetId} disabled={!native.available} icon="windows" title="Windows · WebView2"
                    tag={t.singleExe} detail={native.available ? t.webview2 : native.checking ? t.nativeChecking : t.nativeUnavailable} note={!native.available && !native.checking ? native.reason : undefined} noteTitle={native.detail}
                    onSelect={() => setTarget(webview2TargetId)}/>];
                })}
                {(['win32', 'linux'] as const).map(platform => {
                  const items = tauri.filter(item => item.platform === platform);
                  if (!items.length) return null;
                  const id = items.find(item => item.id === target)?.id ?? items[0].id;
                  return <FormatCard key={`tauri-${platform}`} active={target === id} icon={platformIcon[platform]} title={`${platformName[platform]} · Tauri 2`} tag={platform === 'linux' ? 'ELF ZIP' : t.singleExe}
                    detail={zh ? '浏览器本地组装（实验性）' : 'In-browser assembly (experimental)'} onSelect={() => setTarget(id)}>
                    <select className="gp-field gp-arch" aria-label={`${platformName[platform]} Tauri ${t.architecture}`} value={id} onChange={event => {setTarget(event.target.value); setArtifact(undefined);}}>
                      {items.map(item => <option key={item.id} value={item.id}>{item.architecture === 'arm64' ? 'ARM64' : 'x64'}</option>)}
                    </select>
                  </FormatCard>;
                })}
                {tauri.some(item => item.id === tauriMacTargetId) && <FormatCard active={selectedMac} icon="apple" title="macOS · Tauri 2" tag="Universal"
                  detail={zh ? 'Intel 与 Apple Silicon · APP 压缩包（实验性）' : 'Intel + Apple Silicon · APP ZIP (experimental)'} onSelect={() => setTarget(tauriMacTargetId)}/>}
              </div>
            </>}
            {(builtInNative(androidTargetId) || builtInIOS || mobile.length > 0) && (() => {
              const native = nativeCard(androidTargetId);
              return <>
                <h3 className="gp-group-title">{t.mobile}</h3>
                <div className="gp-fmts" role="radiogroup" aria-label={t.mobile}>
                  {mobile.map(({id, platform}) => <FormatCard key={id} active={target === id} icon={platform === 'ios' ? 'apple' : 'android'}
                    title={platform === 'ios' ? 'iOS · Tauri 2' : 'Android · Tauri 2'} tag={platform === 'ios' ? 'IPA' : 'APK'}
                    detail={platform === 'ios' ? t.ios : zh ? 'ARM64 · 浏览器本地签名' : 'ARM64 · Signed locally'} onSelect={() => setTarget(id)}/>)}
                  {builtInNative(androidTargetId) && <FormatCard active={target === androidTargetId} disabled={!native.available} icon="android" title="Android" tag="APK"
                    detail={native.available ? t.android : native.checking ? t.nativeChecking : t.nativeUnavailable} note={!native.available && !native.checking ? native.reason : undefined} noteTitle={native.detail}
                    onSelect={() => setTarget(androidTargetId)}/>}
                  {builtInIOS && <FormatCard active={target === iosTargetId} icon="apple" title="iOS · .ipa" tag={t.iosTag} detail={t.ios} onSelect={() => setTarget(iosTargetId)}/>}
                </div>
              </>;
            })()}
            {exportTargets.length > 0 && <>
              <h3 className="gp-group-title">{t.other}</h3>
              <div className="gp-fmts" role="radiogroup" aria-label={t.other}>
                {exportTargets.map(item => <FormatCard key={item.id} active={target === item.id} icon="box" title={item.id} detail={item.id} onSelect={() => setTarget(item.id)}/>)}
              </div>
            </>}
            {(selectedDesktop || selectedWK || selectedWebView2 || selectedTauri || selectedAndroid || selectedIOS) && <div className="gp-card gp-desk-opts">
              {selectedDesktop ? <DesktopOptions locale={locale} distribution={selectedDesktop} settings={desktopSettings} onChange={value => {setDesktopSettings(value); setArtifact(undefined);}} locals={desktopFiles} onArchiveFile={(id,file) => setDesktopFiles(current => ({...current,[id]:file}))}/>
                : selectedWK ? <WKWebViewOptions locale={locale} settings={desktopSettings} onChange={value => {setDesktopSettings(value); setArtifact(undefined);}} local={wkShellFile} onFile={setWKShellFile}/>
                : selectedWebView2 || selectedTauri ? <div className="desktop-options">
                  <p className="gp-note">{selectedMac ? (zh ? '需 macOS 13 或更高版本。解压后得到 .app，未经开发者签名和公证。' : 'Requires macOS 13+. Extract the .app. Not Developer ID signed or notarized.')
                    : selectedLinux ? (zh ? '解压后运行单文件程序，需 GTK 3 和 WebKitGTK 4.1。若解压工具丢失执行权限，请在文件属性中允许执行。' : 'Extract the executable and allow execution in file properties. Requires GTK 3 and WebKitGTK 4.1.')
                    : selectedTauri ? (zh ? '生成未签名 EXE，运行需要 WebView2。' : 'Unsigned EXE. Requires WebView2.') : t.webview2Note}</p>
                  {selectedTauri && <label>{zh ? '存档标识（可选）' : 'Save ID (optional)'}
                    <input className="gp-field wide" maxLength={150} spellCheck={false} value={tauriIdentifier} placeholder={desktopSettings.packageName || options.title}
                      onChange={event => {setTauriIdentifier(event.target.value); setArtifact(undefined);}}/>
                    <span className="gp-note">{zh ? '留空使用应用名称。同一作品更新时沿用原标识，同名作品请填写不同标识。' : 'Defaults to the app name. Keep this ID for updates and use distinct IDs for games with the same name.'}</span>
                  </label>}
                  <DesktopWindowOptions locale={locale} settings={desktopSettings} onChange={value => {setDesktopSettings(value); setArtifact(undefined);}}/>
                </div>
                : selectedIOS ? <IOSOptions embedded={!!selectedMobile} locale={locale} settings={iosSettings} onChange={value => {setIOSSettings(value); setArtifact(undefined);}} desktop={desktopSettings} onDesktopChange={value => {setDesktopSettings(value); setArtifact(undefined);}}
                  local={iosFile} onFile={value => {setIOSFile(value); setArtifact(undefined);}} templateURL={iosURL} onTemplateURL={value => {setIOSURL(value); setArtifact(undefined);}}
                  templateSha256={iosSha} onTemplateSha256={value => {setIOSSha(value); setArtifact(undefined);}}/>
                : <AndroidOptions signing={selectedMobile ? {key: signingKey, change: key => {setSigningKey(key); setArtifact(undefined);}} : undefined} locale={locale} settings={androidSettings} onChange={value => {setAndroidSettings(value); setArtifact(undefined);}} desktop={desktopSettings} onDesktopChange={value => {setDesktopSettings(value); setArtifact(undefined);}}/>}
            </div>}
          </fieldset>

          <div className={`gp-export-bar${task === 'export' ? ' is-busy' : ''}`}>
            {task === 'export' ? <div className="gp-progress" role="status">
              <div className="gp-progress-top"><b>{status}</b>{percent !== null && <span>{percent}%</span>}</div>
              <span className="gp-track"><i style={{width: percent === null ? undefined : `${percent}%`}} className={percent === null ? 'is-indeterminate' : ''}/></span>
            </div> : <div className="gp-sum"><b>{targetLabel[0]}</b><span>{targetLabel[1]}</span></div>}
            {task === 'export' && <button type="button" className="gp-btn" onClick={() => controller.current?.abort()}>{t.cancel}</button>}
            <button type="button" className="gp-btn-primary lg" disabled={busy || checkingRuntime} onClick={() => void build(false)}><Icon name="download"/>{t.download}</button>
          </div>
          {artifact && !busy && <div className="gp-done"><Icon name="check"/><div><b>{artifact.filename}</b><small>{status}</small></div>
            <a href={artifact.url} download={artifact.filename}>{t.downloadAgain}</a></div>}
          {artifact && !busy && /\.exe$/i.test(artifact.filename) && <details className="gp-note">
            <summary>{zh ? 'Windows 提示“无法打开这些文件”？' : 'Windows says “These files can’t be opened”?'}</summary>
            <p>{zh ? '浏览器保存的 EXE 可能带有受限制的来源标记。如果这是你自己打包且信任的作品，右键该 EXE → 属性 → 常规，勾选“解除锁定”并应用。若没有此选项，请检查设备的下载策略。'
              : 'Windows may restrict a browser download based on its source. For a trusted project you packaged yourself, right-click the EXE → Properties → General, select Unblock and apply. If unavailable, check your device’s download policy.'}</p>
          </details>}
          {!artifact && !busy && (status === t.cancelled || status === t.failed) && <p className="gp-status" role="status">{status}</p>}
          {warnings.length > 0 && <ul className="gp-warnings">{warnings.map(warning => <li key={warning}><Icon name="warn"/>{warning}</li>)}</ul>}
        </section>
      </>}

      <section className="gp-why gp-wrap" id="gp-why">
        <div className="gp-why-grid">
          <div>
            <div className="gp-sec-num">{t.whyLabel}</div>
            <h2>{t.whyTitle}</h2>
            <p>{t.whyText}</p>
            <dl className="gp-facts">{t.facts.map(([value, label]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
          </div>
          <img className="gp-bench" src={benchmarkImage} alt={t.benchAlt}/>
        </div>
      </section>
    </main>
    <footer className="gp-footer"><div className="gp-wrap gp-footer-row">
      <span>{brand}</span><span>{t.footer}</span>
    </div></footer>
  </div>;
}

function ProjectIcon({icon}: {icon: SelectedIcon}) {
  const [url, setURL] = useState('');
  useEffect(() => {
    const next = URL.createObjectURL(new Blob([new Uint8Array(icon.data).buffer], {type: icon.mediaType}));
    setURL(next); return () => URL.revokeObjectURL(next);
  }, [icon]);
  return url ? <img src={url} alt=""/> : null;
}

