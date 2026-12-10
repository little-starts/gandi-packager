import type {ElectronDistribution, ElectronTargetDistribution} from './electron';

// Source: Electron v22.3.27 release SHASUMS256.txt, verified 2026-11-14.
// This compatibility version matches the predecessor's target OS generation.
const version = '22.3.27';
const binaries: Array<[string, ElectronDistribution['platform'], ElectronDistribution['architecture'], string]> = [
  ['electron-win32', 'win32', 'ia32', '1119ac7112590cb9c10a8c9b0bb5be65c0e11648a4f1311e6b7a5a00e497c2ce'],
  ['electron-win64', 'win32', 'x64', 'ad723ed7dad32f9459f7a9de1fd6d718cf713c4809c2431503bea62ce8f786e6'],
  ['electron-win-arm', 'win32', 'arm64', '555371d63cae449625c169e9c32b00b1530cdee29bccef8b832f57cebfe8824e'],
  ['electron-linux64', 'linux', 'x64', '631d8eb08098c48ce2b29421e74c69ac0312b1e42f445d8a805414ba1242bf3a'],
  ['electron-linux-arm32', 'linux', 'armv7l', '9f8372606e5ede83cf1c73a3d8ff07047e4e3ef614aa89a76cd497dc06cf119d'],
  ['electron-linux-arm64', 'linux', 'arm64', '60279395a5ce4eaf3c08f1e717771b203830902d3fe3a7c311bc37deb1a0e15e'],
  ['electron-mac-x64', 'darwin', 'x64', '01f053d08cb2855acb14f0465f4e36324a41bd13b3b2ead142970a56df3e9db1'],
  ['electron-mac-arm64', 'darwin', 'arm64', '2b87e9f766692caaa16d7750bfab2f609c0eab906f55996c7d438d8e18ac8867']
];

const archives: ElectronDistribution[] = binaries.map(([id, platform, architecture, sha256]) => ({
  id, platform, architecture, sha256, version,
  url: `https://github.com/electron/electron/releases/download/v${version}/electron-v${version}-${platform}-${architecture}.zip`
}));

export const electronDistributions: ElectronTargetDistribution[] = [...archives, {
  id: 'electron-mac', platform: 'darwin', architecture: 'universal', version,
  archives: [archives.find(item => item.id === 'electron-mac-x64')!, archives.find(item => item.id === 'electron-mac-arm64')!]
}];
