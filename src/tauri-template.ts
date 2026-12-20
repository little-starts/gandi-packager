declare const __TAURI_SHELL_SHA256__: Record<'x64' | 'arm64' | 'universal' | 'linuxX64' | 'linuxArm64' | 'android' | 'ios', string>;

// Vite emits a hashed asset for the web app and embeds it in the offline IIFE.
const urls = import.meta.glob<string>(
  ['../native/tauri/target/release/gandi-player.exe', '../native/tauri/target/aarch64-pc-windows-msvc/release/gandi-player.exe',
    '../native/tauri/target/universal-apple-darwin/release/gandi-player',
    '../native/tauri/target/ios/release/player.zip', '../native/tauri/target/android/release/player.apk',
    '../native/tauri/target/x86_64-unknown-linux-gnu/release/gandi-player',
    '../native/tauri/target/aarch64-unknown-linux-gnu/release/gandi-player'],
  {query: '?url', import: 'default', eager: true}
);
const template = (url: string, sha256: string) => url && sha256 ? {
  sha256,
  async loadShell({signal}: {signal?: AbortSignal}) {
    const response = await fetch(url, {signal});
    if (!response.ok) throw Error(`Tauri template: HTTP ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  }
} : undefined;
export const tauriTemplates = {
  tauriMobileShells: {
    android: template(urls['../native/tauri/target/android/release/player.apk'], __TAURI_SHELL_SHA256__.android),
    ios: template(urls['../native/tauri/target/ios/release/player.zip'], __TAURI_SHELL_SHA256__.ios)
  },
  tauriShell: template(urls['../native/tauri/target/release/gandi-player.exe'], __TAURI_SHELL_SHA256__.x64),
  tauriArm64Shell: template(urls['../native/tauri/target/aarch64-pc-windows-msvc/release/gandi-player.exe'], __TAURI_SHELL_SHA256__.arm64),
  tauriMacShell: template(urls['../native/tauri/target/universal-apple-darwin/release/gandi-player'], __TAURI_SHELL_SHA256__.universal),
  tauriLinuxShells: {
    x64: template(urls['../native/tauri/target/x86_64-unknown-linux-gnu/release/gandi-player'], __TAURI_SHELL_SHA256__.linuxX64),
    arm64: template(urls['../native/tauri/target/aarch64-unknown-linux-gnu/release/gandi-player'], __TAURI_SHELL_SHA256__.linuxArm64)
  }
};
