export type RuntimeId = 'scratch' | 'gandi' | 'gandi3' | (string & {});
export type JsonObject = Record<string, any>;
export type ProjectInput = Uint8Array | ArrayBuffer | Blob;
export interface ProjectSource {
  read(signal?: AbortSignal): Promise<Uint8Array>;
  name: string;
}
export interface AssetReference {
  path: string;
  source: string;
  /** Original numbered local filename in a Scratch 2 archive, when present. */
  archivePath?: string;
}
export interface ProjectAnalysis {
  runtime: RuntimeId | null;
  scenes: number;
  targets: number;
  extensions: string[];
  capabilities: string[];
  assets: AssetReference[];
}
export interface InspectedProject {
  original: Uint8Array;
  format: 'sb3' | 'sb2' | 'sb1' | 'json';
  json: JsonObject | null;
  files: Map<string, Uint8Array>;
  projectPath: string | null;
  analysis: ProjectAnalysis;
}
export interface RuntimeFile {
  path: string;
  data: Uint8Array;
  sha256?: string;
  mediaType?: string;
}
/** Manifest entry delivered by the trusted package host to the isolated player. */
export interface PackagedResource {
  path: string;
  sha256: string;
  mediaType: string;
  data?: string;
  url?: string;
}
export interface RuntimeManifest {
  schemaVersion: 1;
  id: RuntimeId;
  version: string;
  source?: {repository: string; commit: string};
  entry: string;
  capabilities: string[];
  files: Array<{path: string; sha256: string; mediaType?: string}>;
  notices: string;
  /** Explicit compiled-program ABI and exact executable build identity. */
  compiledRelease?: {abi: string; vmRevision: string};
  /** Optional trusted authoring helper, covered by the runtime file hashes. */
  tools?: {costumes?: string; compiler?: string};
  distribution: 'verified' | 'review-required';
  /** Allowed values for options restricted by this runtime. Omitted keys are unrestricted. */
  playerOptions?: PlayerOptionConstraints;
}
export interface RuntimeBundle {
  manifest: RuntimeManifest;
  files: RuntimeFile[];
}
export interface RuntimeAdapter {
  id: RuntimeId;
  describe?(signal?: AbortSignal): Promise<RuntimeManifest>;
  analyze?(project: InspectedProject): Partial<ProjectAnalysis>;
  load(signal?: AbortSignal): Promise<RuntimeBundle>;
}
export interface SiteInjection {
  /** Extra markup appended to the host document `<head>`. */
  headHtml?: string;
  /** Extra markup appended to the host document `<body>`. */
  bodyHtml?: string;
  /** Inline CSS strings appended to the host document `<head>`. */
  styles?: string[];
  /** JavaScript source strings injected into the host document before the player host script. */
  scripts?: string[];
  /** Optional JSON payload exposed to injected scripts via `#gandi-packager-inject-data`. */
  data?: Record<string, unknown>;
  /** Extra static files added to directory/archive outputs (relative path -> bytes or UTF-8 text). */
  files?: Record<string, Uint8Array | string>;
}
export interface SiteTransformContext {
  project: PreparedProject;
  mode: 'html' | 'zip' | 'zip-one-asset';
  desktop: boolean;
  signal?: AbortSignal;
}
export interface ExportPostProcessContext {
  project: PreparedProject;
  target: string;
  signal?: AbortSignal;
}
export interface PackagerPlugin {
  id: string;
  prepare?(context: PreparationContext): Promise<void>;
  /** Runtime additions are compiled resources, never function source templates. */
  files?(context: PreparationContext): Promise<RuntimeFile[]>;
  /** Modify, add or remove generated site files before packaging. */
  transformSite?(files: Record<string, Uint8Array>, context: SiteTransformContext): Promise<void> | void;
  /** Transform or post-process the final exported artifact. */
  afterExport?(artifact: Artifact, context: ExportPostProcessContext): Promise<Artifact | void> | Artifact | void;
}
export interface ProgressEvent {
  phase: 'read' | 'analyze' | 'assets' | 'runtime' | 'precompile' | 'desktop-download' | 'export';
  completed: number;
  total: number;
  message?: string;
  /** A zero total is unknown unless done is true. */
  done?: boolean;
  /** Per-event snapshots; changing these never changes the conversion result. */
  conversion?: {kind: 'audio'; stats: AudioConversionStats} |
    {kind: 'costumes'; stats: import('./costume-conversion').CostumeConversionStats};
}
export interface TaskContext {
  signal?: AbortSignal;
  onProgress?: (event: ProgressEvent) => void;
}
export interface PlayerOptions {
  title: string;
  width: number;
  height: number;
  autoplay: boolean;
  /** Show the host menu and its launcher. */
  showControls: boolean;
  /** Visibility of host pause/resume controls; internal pause remains available. */
  showPauseButton: boolean;
  /** Ask the host to close after actual project execution stops. */
  closeWhenStopped: boolean;
  framerate: number;
  turbo: boolean;
  interpolation: boolean;
  highQualityPen: boolean;
  /** Use the VM's one-way packaged mode to release decoded source media. */
  packagedRuntime: boolean;
  /** Expose the historical Gandi player stage DOM around the original canvas/UI. */
  playerStageCompatibility: boolean;
  /** Maximum edge of a whole SVG texture or a baked costume; tiled rendering retains its own budget. */
  maxTextureDimension: number;
  compiler: boolean;
  warpTimer: boolean;
  fencing: boolean;
  maxClones: number | 'unlimited';
  resizeMode: 'preserve-ratio' | 'stretch' | 'dynamic-resize' | 'dynamic-fit-width' | 'dynamic-fit-height';
}
export type PlayerOptionConstraints = {[K in keyof PlayerOptions]?: PlayerOptions[K][]};
export interface AudioConversionStats {converted: number; references: number; inputBytes: number; outputBytes: number}
export interface PrepareOptions extends TaskContext {
  /** Optional external HTML/script/style/file injection into packaged outputs. */
  inject?: SiteInjection;
  /** Compile without running block scripts and omit block graphs in the release. */
  precompile?: boolean;
  /**
   * Allow a project that already carries a compiled program. Its digest is computed from the
   * file itself, so it proves integrity, not origin: such a project runs JavaScript it brings.
   * Set this only for projects whose source the host trusts (for example its own earlier output).
   */
  trustCompiledProgram?: boolean;
  loadingScreen?: import('./loading-screen').LoadingScreenSettings;
  loadingBrand?: import('./loading-screen').LoadingBrand;
  costumes?: import('./costume-settings').CostumeSettings;
  virtualControls?: import('./virtual-controls').VirtualControlsSettings;
  audio?: import('./audio-settings').AudioSettings;
  /** Local PNG/ICO bytes; never a URL, HTML or executable theme. */
  icon?:Uint8Array;
  presentation?: import('./presentation').Presentation;
  runtime?: RuntimeId;
  player?: Partial<PlayerOptions>;
  resolveAsset?: (reference: AssetReference, signal?: AbortSignal) => Promise<Uint8Array>;
}
export interface PreparationContext extends TaskContext {
  inject?: SiteInjection;
  loadingScreen?: import('./loading-screen').LoadingScreenSettings;
  loadingBrand?: import('./loading-screen').LoadingBrand;
  preloadCostumes?: boolean;
  virtualControls?: import('./virtual-controls').VirtualControlsSettings;
  icon?:import('./application-icon').ApplicationIcon;
  /** Kept separately because validation also fills a default presentation. */
  presentationSource?: 'uploaded' | 'default';
  presentation: import('./presentation').Presentation;
  project: InspectedProject;
  runtime: RuntimeBundle;
  options: PlayerOptions;
}
export interface PreparedProject extends PreparationContext {
  compiledProgram?: CompiledProgramReceipt;
  costumeConversion?: import('./costume-conversion').CostumeConversionStats;
  audioConversion?: AudioConversionStats;
  archive: Uint8Array;
  extraFiles: RuntimeFile[];
}
export interface Artifact {
  costumeConversion?: import('./costume-conversion').CostumeConversionStats;
  audioConversion?: AudioConversionStats;
  filename: string;
  type: string;
  data: Uint8Array;
  warnings: string[];
}
export interface CompiledProgramReceipt {abi: string; vmRevision: string; digest: string}
export interface CompiledProjectData {json: string; files: Array<{path: string; data: Uint8Array}>}
/** Trusted authoring transport. Project data cannot select or configure it. */
export interface AuthoringCompilerRequest {
  bytes: Uint8Array;
  tool: Uint8Array;
  runtime: Pick<RuntimeManifest, 'id' | 'version' | 'compiledRelease'>;
  player: PlayerOptions;
  resources: Array<{path: string; data: Uint8Array}>;
}
export type AuthoringCompiler = (request: AuthoringCompilerRequest, signal?: AbortSignal) => Promise<CompiledProjectData>;
export interface ExportTarget {
  id: string;
  export(project: PreparedProject, context: TaskContext): Promise<Artifact>;
}
export interface PackagerConfiguration {
  runtimes: RuntimeAdapter[];
  plugins?: PackagerPlugin[];
  targets?: ExportTarget[];
  /** Trusted authoring transport used when a project is precompiled outside a browser. */
  authoringCompiler?: AuthoringCompiler;
  /**
   * Host policy: every export must play an intro animation. Loading screens that ask for
   * intro 'none' are rejected, whether they come from the UI, a settings file or the legacy API.
   */
  requireIntro?: boolean;
}
