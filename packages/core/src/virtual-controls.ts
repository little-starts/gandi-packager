import {PackagerError} from './errors';
import {base64} from './bytes';
import {validateApplicationIcon} from './application-icon';

export interface VirtualControl {
  value: string;
  /** Centre distance from the selected side and bottom edge, before responsive scaling. */
  x: number; y: number; r: number; slot: 'left' | 'right';
  image?: string;
}
export interface VirtualControlsSettings {
  source: 'project' | 'custom' | 'off';
  visibility: 'touch' | 'always';
  controls: VirtualControl[];
}
export interface VirtualLayoutOptions {
  /** Drop http(s) button image URLs saved by editors instead of failing project layouts. */
  stripRemoteImages?: boolean;
}
export const defaultVirtualControls: VirtualControlsSettings = {source: 'project', visibility: 'touch', controls: []};
const allowedControlKeys = ['value', 'x', 'y', 'r', 'slot', 'image', 'label', 'minR', 'maxR'];
const fail = (message: string): never => {throw new PackagerError('VIRTUAL_CONTROLS', message);};
function object(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input) || ![Object.prototype, null].includes(Object.getPrototypeOf(input))) fail('Virtual controls require plain data objects.');
  return input as Record<string, unknown>;
}
export function virtualKey(value: string): string | undefined {
  const special: Record<string, string> = {space: ' ', enter: 'Enter', 'up arrow': 'ArrowUp', 'down arrow': 'ArrowDown', 'left arrow': 'ArrowLeft', 'right arrow': 'ArrowRight'};
  return (Object.hasOwn(special, value) ? special[value] : undefined) ||
    (/^[a-z0-9]$/.test(value) ? value : undefined);
}
export function validateVirtualLayout(input: unknown, options: VirtualLayoutOptions = {}): VirtualControl[] {
  if (!Array.isArray(input) || input.length > 64) fail('A virtual layout must contain at most 64 controls.');
  const joysticks = new Set<string>();
  return (input as unknown[]).map(item => {
    const value = object(item);
    if (Object.keys(value).some(key => !allowedControlKeys.includes(key))) fail('Unsupported virtual control property.');
    if (value.label !== undefined && value.label !== null && (typeof value.label !== 'string' || value.label.length > 64)) fail('Invalid virtual control label.');
    for (const bound of [value.minR, value.maxR]) {
      if (bound !== undefined && bound !== null && (typeof bound !== 'number' || !Number.isFinite(bound) || bound < 0 || bound > 512)) fail('Invalid virtual control radius bounds.');
    }
    const id = value.value;
    if (typeof id !== 'string' || !(virtualKey(id) || ['joystick-left', 'joystick-right'].includes(id))) fail('Unsupported virtual key or joystick.');
    const joystick = (id as string).startsWith('joystick-');
    if (joystick && joysticks.has(id as string)) fail('A joystick ID may appear only once in a layout.');
    joysticks.add(id as string);
    const control = {value: id as string, x: value.x, y: value.y, r: value.r ?? (joystick ? 50 : 26), slot: value.slot ?? 'left'};
    if (![control.x, control.y, control.r].every(number => typeof number === 'number' && Number.isFinite(number)) ||
        (control.x as number) < 0 || (control.x as number) > 4096 || (control.y as number) < 0 || (control.y as number) > 4096 ||
        (control.r as number) < 8 || (control.r as number) > 256 || !['left', 'right'].includes(control.slot as string)) fail('Invalid virtual control coordinates, radius or side.');
    let image: string | undefined;
    if (value.image !== undefined && value.image !== null && value.image !== '') {
      if (typeof value.image !== 'string') return fail('Virtual button images must be embedded PNG data, at most 512 KiB.');
      const rawImage: string = value.image;
      if (options.stripRemoteImages && /^https?:\/\/\S+$/i.test(rawImage)) {
        image = undefined;
      } else {
        if (rawImage.length > 700000 || !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(rawImage)) fail('Virtual button images must be embedded PNG data, at most 512 KiB.');
        const encoded = rawImage.slice('data:image/png;base64,'.length);
        let bytes: Uint8Array;
        try {bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));} catch {return fail('Invalid virtual button PNG encoding.');}
        if (bytes.length > 512 * 1024 || base64(bytes) !== encoded || validateApplicationIcon(bytes,256).mediaType !== 'image/png') fail('Invalid virtual button PNG.');
        image = rawImage;
      }
    }
    return {...control, ...(image ? {image} : {})} as VirtualControl;
  });
}
export function validateVirtualControls(input: unknown = defaultVirtualControls): VirtualControlsSettings {
  const value = {...defaultVirtualControls, ...object(input)};
  if (Object.keys(value).some(key => !['source', 'visibility', 'controls'].includes(key)) ||
      !['project', 'custom', 'off'].includes(value.source) || !['touch', 'always'].includes(value.visibility)) fail('Invalid virtual controls settings.');
  const controls = validateVirtualLayout(value.controls);
  if (value.source !== 'custom' && controls.length) fail('Only a custom layout may supply controls.');
  return {...value, controls};
}

/** Initial validation includes dormant scenes, without requiring an extension ID. */
export function projectHasVirtualControls(json: unknown): boolean {
  if (!json || typeof json !== 'object') return false;
  const stack: unknown[] = [json]; let found = false;
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    if (Array.isArray(node)) {for (const child of node) stack.push(child); continue;}
    const value = node as Record<string, any>;
    const layout = value.gandi?.configs?.virtualControl?.configData;
    if (layout !== undefined && layout !== null) found = validateVirtualLayout(layout, {stripRemoteImages: true}).length > 0 || found;
    for (const child of Object.values(value)) stack.push(child);
  }
  return found;
}
