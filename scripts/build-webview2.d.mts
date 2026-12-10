/// <reference types="node" />
export const webView2SDK: {version: string; sha256: string};
export function hash(bytes: Uint8Array): string;
export function refreshPreparedHost(document: string, assets: {script: Uint8Array | string; style: Uint8Array | string; bootstrap?:Uint8Array|string}): Buffer;
export function refreshPreparedGuest(document: string, bootstrap: Uint8Array | string): Buffer;
export function buildWebView2(options: {
  siteDirectory: string;
  settings: Record<string, any>;
  hostFiles: Record<string, Uint8Array>;
  output: string;
  buildDirectory: string;
  applicationId: string;
  icon?: Uint8Array;
  notices?: Record<string, Uint8Array>;
  siteOverrides?: Record<string, Uint8Array>;
}): Record<string, any>;
