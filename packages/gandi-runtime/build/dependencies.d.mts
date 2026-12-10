export interface RuntimeDependencyState {
  source: string;
  snapshot: string;
  commit: string;
  dependencyRoots: string[];
  dependencies?: Record<string, unknown>;
}
export function readDependencyProfile(directory?: string): {
  manifest: {gandiCommit: string; dependencies: Record<string,string>};
  manifestBytes: Uint8Array; lockBytes: Uint8Array;
  manifestSHA256: string; lockSHA256: string; profileSHA256: string;
};
export function installRuntimeDependencies(options: {root: string | URL; profileDirectory?: string; npmCli?: string}): Promise<RuntimeDependencyState>;
export function verifyRuntimeDependencies(options: {root: string | URL; local: RuntimeDependencyState; profileDirectory?: string}): Record<string, unknown>;
export function linkRuntimeDependencies(local: RuntimeDependencyState): void;
