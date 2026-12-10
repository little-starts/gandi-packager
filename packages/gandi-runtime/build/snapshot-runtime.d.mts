export interface SnapshotRemoteSpec {
  owner: string;
  repo: string;
  cacheKey: string;
  urls: string[];
}

export interface SnapshotState {
  source: string;
  snapshot: string;
  commit: string;
  dependencyRoots: string[];
}

export function resolveGitHubRemotes(repository: string, commit: string): SnapshotRemoteSpec;
export function snapshotGandiRuntime(options?: {root?: string | URL; source?: string}): Promise<SnapshotState>;
