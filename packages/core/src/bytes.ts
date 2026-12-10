import {PackagerError} from './errors';

export const utf8 = new TextEncoder();
export const text = (bytes: Uint8Array) => new TextDecoder('utf-8', {fatal: true}).decode(bytes);

export function safePath(value: string): string {
  if (!value || value.includes('\\') || value.startsWith('/') || /[\x00-\x1f:]/.test(value) ||
      value.split('/').some(part => part === '..' || part === '.' || part === '')) {
    throw new PackagerError('UNSAFE_PATH', `Invalid archive path: ${value}`);
  }
  return value;
}

export function base64(bytes: Uint8Array): string {
  let result = '';
  for (let i = 0; i < bytes.length; i += 24576) {
    result += btoa(String.fromCharCode(...bytes.subarray(i, i + 24576)));
  }
  return result;
}

export async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes).buffer);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export function downloadName(title: string): string {
  return title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').replace(/[. ]+$/g, '').slice(0, 120) || 'project';
}
