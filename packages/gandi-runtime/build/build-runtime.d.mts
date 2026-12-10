export interface BuildGandiRuntimeOptions {
  root: string | URL;
  entry?: string;
  compilerEntry?: string;
  workerPreludeEntries?: string[];
  profileDirectory?: string;
}

export interface GandiRuntimeManifest {
  schemaVersion: 1;
  id: 'gandi3';
  version: string;
  source: {repository: string; commit: string};
  entry: string;
  capabilities: string[];
  tools: {costumes: string; compiler?: string};
  files: Array<{path: string; sha256: string; mediaType: string}>;
  notices: string;
  distribution: string;
  compiledRelease?: {abi: string; vmRevision: string};
}

export function buildGandiRuntime(options: BuildGandiRuntimeOptions): Promise<GandiRuntimeManifest>;
