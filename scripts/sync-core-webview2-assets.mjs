import {copyFileSync, cpSync, mkdirSync, rmSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const target = path.join(root, 'packages/core/webview2');
rmSync(target, {recursive: true, force: true});
mkdirSync(target, {recursive: true});

copyFileSync(path.join(root, 'native/webview2/Player.cs'), path.join(target, 'Player.cs'));
copyFileSync(path.join(root, 'packages/core/src/desktop/webview2-preload.js'), path.join(target, 'webview2-preload.js'));

// Android template (Gradle project + host preload) for the packaged android builder.
const android = path.join(root, 'packages/core/android-template');
rmSync(android, {recursive: true, force: true});
const templateSource = path.join(root, 'native/android');
cpSync(templateSource, android, {recursive: true, filter: source => {
  const relative = path.relative(templateSource, source).split(path.sep).join('/');
  // Only the portable builder template is distributed, never Gradle caches,
  // output APKs, local Android SDK paths, secrets or signing material.
  return !relative || relative === 'app' || relative === 'app/src' || relative === 'app/src/main' ||
    /^(?:app\/)?(?:build|settings)\.gradle\.kts$/.test(relative) ||
    /^(?:gradle\.properties|default-icon\.png|app\/src\/main\/AndroidManifest\.xml)$/.test(relative) ||
    /^app\/src\/main\/java(?:\/template(?:\/MainActivity\.java)?)?$/.test(relative) ||
    /^app\/src\/main\/res(?:\/(?:mipmap-(?:hdpi|mdpi|xhdpi|xxhdpi|xxxhdpi)|values(?:-v35)?)(?:\/(?:ic_launcher\.png|styles\.xml))?)?$/.test(relative);
}});
copyFileSync(path.join(root, 'packages/core/src/desktop/android-preload.js'), path.join(android, 'android-preload.js'));
