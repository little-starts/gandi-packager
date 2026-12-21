import {SigningKey, V2Signer} from 'apk_sign_ts/browser';
import forge from 'node-forge';
import type {Zippable} from 'fflate';
import {zipFiles} from '../archive';
import {safePath, utf8} from '../bytes';
import {checkAbort, PackagerError} from '../errors';

export interface AndroidSigningKey {privateKey: string; certificate: string}

export async function generateAndroidSigningKey(): Promise<AndroidSigningKey> {
  const pair = await crypto.subtle.generateKey({name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256'}, true, ['sign', 'verify']);
  const der = await crypto.subtle.exportKey('pkcs8', pair.privateKey);
  const privateKey = forge.pem.encode({type: 'PRIVATE KEY', body: forge.util.createBuffer(der).getBytes()});
  const key = forge.pki.privateKeyFromPem(privateKey);
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.setRsaPublicKey(key.n, key.e);
  cert.serialNumber = '01' + forge.util.bytesToHex(forge.util.createBuffer(crypto.getRandomValues(new Uint8Array(15))).getBytes());
  cert.validity.notAfter.setFullYear(cert.validity.notBefore.getFullYear() + 30);
  cert.setSubject([{name: 'commonName', value: 'Gandi Packager'}]);
  cert.setIssuer(cert.subject.attributes);
  cert.sign(key, forge.md.sha256.create());
  return {privateKey, certificate: forge.pki.certificateToPem(cert)};
}

const invalid = (): never => {throw new PackagerError('TAURI_TEMPLATE', 'Invalid Android template manifest.');};

/** aapt2 binary XML. Append replacements to the pool, retaining every resource-map index. */
export function androidManifest(bytes: Uint8Array, id: string, label: string, version: string, code: number, orientation: string, updates=false) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const u16 = (i: number) => v.getUint16(i, true), u32 = (i: number) => v.getUint32(i, true);
  if (u32(0) !== 0x80003 || u32(4) !== bytes.length || u32(8) !== 0x1c0001 || u32(20)) invalid();
  const end = 8 + u32(12), count = u32(16), start = 8 + u32(28), unicode = !(u32(24) & 256);
  if (end > bytes.length || start < 36 + count * 4 || start >= end) invalid();
  const decoder = new TextDecoder(unicode ? 'utf-16le' : 'utf-8', {fatal: true});
  const strings = Array.from({length: count}, (_, i) => {
    let at = start + u32(36 + i * 4);
    if (unicode) return decoder.decode(bytes.subarray(at + 2, at + 2 + u16(at) * 2));
    at += bytes[at] & 128 ? 2 : 1;
    const n = bytes[at] & 128 ? ((bytes[at++] & 127) << 8) | bytes[at++] : bytes[at++];
    return decoder.decode(bytes.subarray(at, at + n));
  });
  const appended: number[] = [];
  const length = (n: number) => n < 128 ? [n] : [128 | (n >> 8), n & 255];
  const replace = (index: number, value: string) => {
    if (index >= count || value.length > 4096) invalid();
    v.setUint32(36 + index * 4, end - start + appended.length, true);
    if (unicode) {
      appended.push(value.length & 255, value.length >> 8);
      for (let i = 0; i <= value.length; i++) appended.push(value.charCodeAt(i) & 255, value.charCodeAt(i) >> 8);
    } else {
      const encoded = utf8.encode(value);
      appended.push(...length(value.length), ...length(encoded.length), ...encoded, 0);
    }
  };
  const marker = 'org.gandipackager.template';
  replace(strings.indexOf(marker) >>> 0, id);
  replace(strings.indexOf('GandiTemplateLabel') >>> 0, label);
  strings.forEach((s, i) => {if (s.startsWith(marker + '.')) replace(i, id + s.slice(marker.length));});
  const required = new Set(['versionCode', 'versionName', 'screenOrientation']);
  let removeStart=-1,removeEnd=-1;
  for (let pos = end; pos < bytes.length; pos += u32(pos + 4)) {
    if (u32(pos + 4) < 8 || pos + u32(pos + 4) > bytes.length) invalid();
    if(removeStart>=0 && removeEnd<0){
      if(u16(pos)!==0x103 || strings[u32(pos+20)]!=='uses-permission')invalid();
      removeEnd=pos+u32(pos+4);
    }
    if (u16(pos) !== 0x102) continue;
    const tag = strings[u32(pos + 20)];
    for (let i = 0; i < u16(pos + 28); i++) {
      const attr = pos + 16 + u16(pos + 24) + i * u16(pos + 26), name = strings[u32(attr + 4)];
      if(!updates && tag==='uses-permission' && name==='name' && strings[u32(attr+16)]==='android.permission.REQUEST_INSTALL_PACKAGES')removeStart=pos;
      if (tag === 'manifest' && name === 'versionName') replace(u32(attr + 16), version);
      else if (tag === 'manifest' && name === 'versionCode') v.setUint32(attr + 16, code, true);
      else if (tag === 'activity' && name === 'screenOrientation') v.setInt32(attr + 16, ['landscape', 'portrait'].indexOf(orientation), true);
      else continue;
      required.delete(name);
    }
  }
  if (required.size) invalid();
  while (appended.length % 4) appended.push(0);
  if(removeEnd<removeStart)invalid();
  const size=bytes.length+appended.length-(removeEnd-removeStart);
  v.setUint32(4, size, true);
  v.setUint32(12, end - 8 + appended.length, true);
  v.setUint32(24, u32(24) & ~1, true); // no longer sorted
  const output = new Uint8Array(size);
  output.set(bytes.subarray(0, end)); output.set(appended, end);
  output.set(bytes.subarray(end,removeStart<0?bytes.length:removeStart), end + appended.length);
  if(removeEnd>=0)output.set(bytes.subarray(removeEnd),removeStart+appended.length);
  return output;
}

/** API 24+ accepts v2. Align before signing; game.zip must remain seekable in the installed APK. */
export async function signAndroid(files: Record<string, Uint8Array>, key: AndroidSigningKey, signal?: AbortSignal) {
  const rsa = forge.pki.privateKeyFromPem(key.privateKey);
  const pub = forge.pki.certificateFromPem(key.certificate).publicKey as forge.pki.rsa.PublicKey;
  if (!rsa.n.equals(pub.n) || !rsa.e.equals(pub.e)) throw new PackagerError('ANDROID_KEY', 'Certificate and key do not match.');
  const archive: Zippable = Object.create(null);
  let offset = 0;
  for (const [path, data] of Object.entries(files)) {
    if (/^META-INF\/(?:MANIFEST\.MF|[^/]+\.(?:SF|RSA|DSA|EC))$/i.test(path)) continue;
    const align = path.endsWith('.so') ? 16384 : 4;
    offset += 30 + utf8.encode(safePath(path)).length + 4;
    const pad = (align - offset % align) % align;
    archive[path] = [data, {level: 0, extra: {0x4744: new Uint8Array(pad)}}];
    offset += pad + data.length;
  }
  const bytes = await zipFiles(archive, signal, 0);
  const end = bytes.length - 22;
  if (new DataView(bytes.buffer, bytes.byteOffset).getUint32(end + 16, true) !== offset) invalid();
  const signingKey = SigningKey.fromPEM(key.privateKey, key.certificate);
  const {v2Value} = await new V2Signer({signingKey}).sign(bytes, offset, end);
  checkAbort(signal);
  const size = v2Value.length + 44, output = new Uint8Array(bytes.length + size);
  const block = new DataView(output.buffer, offset);
  output.set(bytes.subarray(0, offset));
  block.setBigUint64(0, BigInt(size - 8), true);
  block.setBigUint64(8, BigInt(v2Value.length + 4), true);
  block.setUint32(16, 0x7109871a, true);
  output.set(v2Value, offset + 20);
  block.setBigUint64(size - 24, BigInt(size - 8), true);
  output.set(utf8.encode('APK Sig Block 42'), offset + size - 16);
  output.set(bytes.subarray(offset), offset + size);
  new DataView(output.buffer).setUint32(end + size + 16, offset + size, true);
  return output;
}
