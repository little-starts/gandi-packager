// This trusted authoring tool runs in an opaque, network-disabled iframe. It is
// built with the exact normalizer/font dependencies used by the player.
import {loadSvgString, serializeSvgToString} from 'scratch-svg-renderer';
import {parseVectorMetadata} from '@gandi-vm/costume-metadata';
import type {CostumeRasterResult} from '@gandi-packager/core/runtime-helpers';

const namespace = 'http://www.w3.org/2000/svg';
const forbidden = new Set(['script', 'foreignobject', 'animate', 'animatemotion', 'animatetransform', 'set', 'discard', 'a']);
const externalCSS = (text: string) => /[@\\]|(?:animation|transition)\s*[:\-]|url\(\s*(?!["']?#)[^)]*\)/i.test(text);
function embeddedPNG(value: string) {
  if (!/^data:image\/png;base64,[A-Za-z0-9+/]*={0,2}$/i.test(value)) return false;
  try {
    const bytes = Uint8Array.from(atob(value.slice(value.indexOf(',') + 1)), character => character.charCodeAt(0));
    if (bytes.length < 24) return false;
    const header = new DataView(bytes.buffer), width = header.getUint32(16), height = header.getUint32(20);
    return header.getUint32(0) === 0x89504e47 && header.getUint32(4) === 0x0d0a1a0a && header.getUint32(12) === 0x49484452 &&
      width > 0 && height > 0 && width <= 4096 && height <= 4096 && width * height <= 16 * 1024 * 1024;
  } catch {return false;}
}

export async function rasterize(svg: Uint8Array, scale: 2 | 4, maxDimension = 2048): Promise<CostumeRasterResult> {
  if (![2, 4].includes(scale) || !(svg instanceof Uint8Array) ||
      !Number.isSafeInteger(maxDimension) || maxDimension < 256 || maxDimension > 16384) return {reason: 'invalid-request'};
  if (svg.length > 4 * 1024 * 1024) return {reason: 'svg-too-large'};
  const source = new TextDecoder('utf-8', {fatal: true}).decode(svg);
  if (/<!DOCTYPE|<!ENTITY/i.test(source)) return {reason: 'unsupported-xml'};
  const parsed = new DOMParser().parseFromString(source, 'image/svg+xml');
  if (parsed.querySelector('parsererror') || parsed.documentElement.namespaceURI !== namespace || parsed.documentElement.localName !== 'svg') return {reason: 'invalid-svg'};
  const elements = parsed.getElementsByTagName('*');
  if (elements.length > 16384) return {reason: 'svg-too-complex'};
  for (const element of Array.from(elements)) {
    if (element.namespaceURI !== namespace || forbidden.has(element.localName.toLowerCase())) return {reason: 'interactive-or-animated-svg'};
    if (element.localName === 'style' && externalCSS(element.textContent || '')) return {reason: 'external-or-dynamic-style'};
    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.localName.toLowerCase(), value = attribute.value.trim();
      // paint2 can composite against the stage in separate passes. Flattening it
      // into one PNG cannot in general preserve those pixels or collision data.
      if (attribute.name.startsWith('data-p2-')) return {reason: 'paint2-svg'};
      if (name.startsWith('on')) return {reason: 'interactive-or-animated-svg'};
      if (name === 'base') return {reason: 'external-resource'};
      if (name === 'href' && !value.startsWith('#') &&
          !(element.localName === 'image' && embeddedPNG(value))) return {reason: 'external-or-unsupported-image'};
      if (externalCSS(value)) return {reason: 'external-or-dynamic-style'};
    }
  }
  const tag = loadSvgString(source), {x, y, width, height} = tag.viewBox.baseVal;
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return {reason: 'invalid-size'};
  const pixelsWide = width * scale, pixelsHigh = height * scale;
  if (!Number.isInteger(pixelsWide) || !Number.isInteger(pixelsHigh)) return {reason: 'fractional-size'};
  if (pixelsWide > maxDimension || pixelsHigh > maxDimension || pixelsWide * pixelsHigh > 16 * 1024 * 1024) return {reason: 'texture-too-large'};
  const canvas = document.createElement('canvas'); canvas.width = pixelsWide; canvas.height = pixelsHigh;
  const context = canvas.getContext('2d'); if (!context) return {reason: 'canvas-unavailable'};
  const url = URL.createObjectURL(new Blob([serializeSvgToString(tag, true)], {type: 'image/svg+xml'}));
  const image = new Image();
  try {
    await new Promise<void>((resolve, reject) => {image.onload = () => resolve(); image.onerror = () => reject(new Error('Cannot decode SVG.')); image.src = url;});
    context.drawImage(image, 0, 0, pixelsWide, pixelsHigh);
    const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('Cannot encode PNG.')), 'image/png'));
    const metadata = parseVectorMetadata(source);
    return {data: new Uint8Array(await png.arrayBuffer()), x, y, width, height,
      ...(metadata && metadata.every(Number.isFinite) ? {metadataCenter: metadata as [number, number]} : {})};
  } finally {image.onload = null; image.onerror = null; image.src = ''; URL.revokeObjectURL(url); canvas.width = canvas.height = 0;}
}

let attached = false;
addEventListener('message', event => {
  if (attached || event.source !== parent || event.data !== 'block-costume-tool' || event.ports.length !== 1) return;
  attached = true;
  const port = event.ports[0];
  let pending = Promise.resolve();
  port.onmessage = event => {
    const request = event.data;
    pending = pending.then(async () => {
      try {
        const result = await rasterize(request.svg, request.scale, request.maxDimension);
        port.postMessage({id: request.id, result}, 'data' in result ? [result.data.buffer] : []);
      } catch {port.postMessage({id: request.id, result: {reason: 'conversion-failed'}});}
    });
  };
  port.start(); port.postMessage({ready: true});
});
