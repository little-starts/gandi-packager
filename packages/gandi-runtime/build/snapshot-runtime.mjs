import {execFileSync} from 'node:child_process';
import {readFileSync, mkdirSync, existsSync, writeFileSync, rmSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const FULL_COMMIT = /^[a-f0-9]{40}$/;

function parseGitHubRepo(repository) {
  if (typeof repository !== 'string') return null;
  const trimmed = repository.trim();
  const httpsMatch = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(trimmed);
  if (httpsMatch) return {owner: httpsMatch[1], repo: httpsMatch[2], preferred: 'https'};
  const sshMatch = /^git@github\.com:([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/.exec(trimmed);
  if (sshMatch) return {owner: sshMatch[1], repo: sshMatch[2], preferred: 'ssh'};
  return null;
}

export function resolveGitHubRemotes(repository, commit) {
  if (!FULL_COMMIT.test(commit || '')) throw new Error('Runtime pin must be a full commit hash.');
  const parsed = parseGitHubRepo(repository);
  if (!parsed) throw new Error(`Unsupported GitHub repository URL in runtime.lock.json: ${repository}`);
  const httpsUrl = `https://github.com/${parsed.owner}/${parsed.repo}.git`;
  const sshUrl = `git@github.com:${parsed.owner}/${parsed.repo}.git`;
  return {
    owner: parsed.owner,
    repo: parsed.repo,
    cacheKey: `${parsed.owner}-${parsed.repo}`,
    urls: parsed.preferred === 'ssh' ? [sshUrl, httpsUrl] : [httpsUrl, sshUrl],
  };
}

function validateLockPaths(paths) {
  if (!Array.isArray(paths) || !paths.length) throw new Error('Runtime lock must declare at least one path.');
  for (const item of paths) {
    if (typeof item !== 'string' || !item || item.includes('\\') || item.startsWith('/') || item.includes(':') ||
        item.split('/').some(part => !part || part === '.' || part === '..')) {
      throw new Error(`Unsafe runtime lock path: ${item}`);
    }
  }
}

function isRemoteGitSource(value) {
  return /^(?:https:\/\/|ssh:\/\/|git@)/i.test(value);
}

function hasCommit(repoDir, commit) {
  try {
    return execFileSync('git', ['-C', repoDir, 'rev-parse', '--verify', `${commit}^{commit}`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim() === commit;
  } catch {
    return false;
  }
}

function gitFetchEnv(remoteUrl) {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (!token || !remoteUrl.startsWith('https://github.com/')) return process.env;
  const auth = Buffer.from(`x-access-token:${token}`).toString('base64');
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${auth}`,
  };
}

function fetchCommitIntoBareCache(repoDir, remoteUrls, commit) {
  if (!existsSync(path.join(repoDir, 'HEAD'))) {
    mkdirSync(repoDir, {recursive: true});
    execFileSync('git', ['init', '--bare', repoDir], {stdio: 'inherit'});
  }
  if (hasCommit(repoDir, commit)) return remoteUrls[0];
  let lastError;
  for (const url of remoteUrls) {
    try {
      execFileSync('git', ['-C', repoDir, 'fetch', '--no-tags', '--depth', '1', url, commit], {
        stdio: 'inherit',
        env: gitFetchEnv(url),
      });
      if (hasCommit(repoDir, commit)) return url;
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`Unable to fetch commit ${commit} from ${remoteUrls.join(' or ')}: ${lastError?.message || 'git fetch failed'}`);
}

export async function snapshotGandiRuntime({root: rootInput, source} = {}) {
  const root = rootInput instanceof URL ? fileURLToPath(rootInput) : path.resolve(rootInput);
  const lockFile = existsSync(path.join(root, 'runtime.lock.json')) ? path.join(root, 'runtime.lock.json') : path.join(packageRoot, 'runtime.lock.json');
  const lock = JSON.parse(readFileSync(lockFile, 'utf8'));
  if (!FULL_COMMIT.test(lock.commit || '')) throw new Error('Runtime pin must be a full commit hash.');
  validateLockPaths(lock.paths);

  const commit = lock.commit;
  const cacheDir = path.join(root, '.cache');
  const out = path.join(cacheDir, 'sources', commit);
  const archive = path.join(cacheDir, `${commit}.tar`);
  mkdirSync(cacheDir, {recursive: true});

  const explicitSource = typeof source === 'string' && source.trim() ? source.trim() : null;
  let gitRepoDir;
  let recordedSource;

  if (!explicitSource || isRemoteGitSource(explicitSource)) {
    const remoteSpec = explicitSource
      ? (parseGitHubRepo(explicitSource) ? resolveGitHubRemotes(explicitSource, commit) : {cacheKey: 'custom-remote', urls: [explicitSource]})
      : resolveGitHubRemotes(lock.repository, commit);
    gitRepoDir = path.join(cacheDir, 'repos', `${remoteSpec.cacheKey}.git`);
    recordedSource = fetchCommitIntoBareCache(gitRepoDir, remoteSpec.urls, commit);
  } else {
    const resolved = path.resolve(explicitSource);
    const resolvedCommit = execFileSync('git', ['-C', resolved, 'rev-parse', `${commit}^{commit}`], {encoding: 'utf8'}).trim();
    if (resolvedCommit !== commit) throw new Error('Runtime pin must be a full commit hash.');
    gitRepoDir = resolved;
    recordedSource = resolved;
  }

  rmSync(out, {recursive: true, force: true});
  mkdirSync(out, {recursive: true});
  // Export committed dependency sources, not a concurrently edited worktree.
  execFileSync('git', ['-C', gitRepoDir, 'archive', '--format=tar', `--output=${archive}`, commit, ...lock.paths]);
  execFileSync('tar', ['-xf', archive, '-C', out]);

  const local = {source: recordedSource, snapshot: out, commit, dependencyRoots: []};
  writeFileSync(path.join(root, 'runtime.local.json'), JSON.stringify(local, null, 2) + '\n');
  console.log(`Pinned dependency snapshot: ${commit}\nSource: ${recordedSource}\n${out}\nLicense review remains pending; snapshot is not a release artifact.`);
  return local;
}
