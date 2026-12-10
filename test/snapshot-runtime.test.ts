import {describe, expect, it} from 'vitest';
import {resolveGitHubRemotes} from '../packages/gandi-runtime/build/snapshot-runtime.mjs';

const commit = '6046f9871ed9af6707b1e1a70e0d2f590e0b7dec';

describe('resolveGitHubRemotes', () => {
  it('resolves HTTPS and SSH GitHub repository URLs with protocol fallback', () => {
    const httpsSpec = resolveGitHubRemotes('https://github.com/kukemc/gandi3', commit);
    expect(httpsSpec.cacheKey).toBe('kukemc-gandi3');
    expect(httpsSpec.urls).toEqual([
      'https://github.com/kukemc/gandi3.git',
      'git@github.com:kukemc/gandi3.git',
    ]);

    const sshSpec = resolveGitHubRemotes('git@github.com:kukemc/gandi3.git', commit);
    expect(sshSpec.cacheKey).toBe('kukemc-gandi3');
    expect(sshSpec.urls).toEqual([
      'git@github.com:kukemc/gandi3.git',
      'https://github.com/kukemc/gandi3.git',
    ]);
  });

  it('rejects non-full commits and non-GitHub repositories', () => {
    expect(() => resolveGitHubRemotes('https://github.com/kukemc/gandi3', 'main')).toThrow('full commit hash');
    expect(() => resolveGitHubRemotes('https://github.com/kukemc/gandi3', '6046f98')).toThrow('full commit hash');
    expect(() => resolveGitHubRemotes('https://example.invalid/kukemc/gandi3', commit)).toThrow('Unsupported GitHub');
  });
});
