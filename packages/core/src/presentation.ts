/** Data-only UI packages. No HTML, CSS source, expressions, handlers or remote URLs. */
import {validateUIImage} from './ui-image';
import {hostUIParts, type HostUIPart} from './host-ui-parts';
import {nativeUIParts, validateNativeUIGrid, type NativeUIPart, type NativeUIGrid} from './native-ui-layout';
export type {NativeUIPart, NativeUIGrid} from './native-ui-layout';
export type {HostUIPart} from './host-ui-parts';
export type UIAction = 'start' | 'pause' | 'stop' | 'fullscreen' | 'licenses';
export type UISlot = 'menu' | 'menuToggle' | 'start' | 'loading' | 'error' | 'licenses' | 'question' | 'monitor' | 'contextMenu' | 'toast' | 'monitorRange' | 'stage' | 'stageOverlay' | 'virtualControls';
export interface UIStyle {background?: string; foreground?: string; accent?: string; radius?: number; fontSize?: number; gap?: number; padding?: number}
export interface UIComponent {
  style?: UIStyle;
  content?: UINode;
  /** Fixed original control/media parts, without replacing their elements. */
  parts?: Partial<Record<NativeUIPart | HostUIPart, UIStyle>>;
  layout?: NativeUIGrid;
  /** Original monitor list header, rows and footer. */
  listLayout?: NativeUIGrid;
  /** Passive stage decoration rectangle, normalized to the displayed stage. */
  placement?: InputRectangle;
}
export interface UINode {
  type: 'column' | 'row' | 'text' | 'button' | 'image';
  text?: string;
  action?: UIAction;
  children?: UINode[];
  style?: UIStyle;
  /** Container-only flex alignment; no selectors, positioning or arbitrary CSS. */
  layout?: {align?: 'start' | 'center' | 'end' | 'stretch'; justify?: 'start' | 'center' | 'end' | 'space-between'; wrap?: boolean};
  /** Image-only fields. Artwork is local, bounded and validated before rendering. */
  source?: string;
  alt?: string;
  width?: number;
  height?: number;
  fit?: 'contain' | 'cover';
}
export interface InputRectangle {x: number; y: number; width: number; height: number}
export interface Presentation {
  version: 1;
  name: string;
  theme: UIStyle;
  components: Partial<Record<UISlot, UIComponent>>;
}
export const defaultPresentation: Presentation = {
  version: 1, name: 'Default', theme: {background: '#151923', foreground: '#f3f4f8', accent: '#7865e9', radius: 12, fontSize: 14, gap: 8, padding: 12},
  components: {}
};
const actions: UIAction[] = ['start', 'pause', 'stop', 'fullscreen', 'licenses'];
const slots: UISlot[] = ['menu', 'menuToggle', 'start', 'loading', 'error', 'licenses', 'question', 'monitor', 'contextMenu', 'toast', 'monitorRange', 'stage', 'stageOverlay', 'virtualControls'];
function object(value: unknown): Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('UI component must be an object.');
  return value as Record<string, any>;
}
function keys(value: Record<string, any>, allowed: string[]) {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new Error(`Unsupported UI property: ${key}`);
}
function style(value: unknown): UIStyle {
  const input = object(value); const result: Record<string, string | number> = {};
  keys(input, ['background', 'foreground', 'accent', 'radius', 'fontSize', 'gap', 'padding']);
  for (const [key, item] of Object.entries(input)) {
    if (['background', 'foreground', 'accent'].includes(key)) {
      if (typeof item !== 'string' || !/^#[0-9a-f]{6}$/i.test(item)) throw new Error(`UI ${key} must be a six-digit hex color.`);
    } else if (typeof item !== 'number' || !Number.isFinite(item) || item < (key === 'fontSize' ? 10 : 0) || item > (key === 'fontSize' ? 36 : 32)) {
      throw new Error(`Invalid UI ${key}.`);
    }
    result[key] = item;
  }
  return result;
}
export function validatePresentation(value: unknown): Presentation {
  const input = object(value);
  if (JSON.stringify(input).length > 65536) throw new Error('UI package exceeds 64 KiB.');
  keys(input, ['version', 'name', 'theme', 'components']);
  if (input.version !== 1 || typeof input.name !== 'string' || input.name.length > 80) throw new Error('Unsupported UI package.');
  let count = 0;
  const node = (value: unknown, slot: UISlot, depth = 0, insideButton = false): UINode => {
    const item = object(value);
    keys(item, ['type', 'text', 'action', 'children', 'style', 'layout', 'source', 'alt', 'width', 'height', 'fit']);
    if (++count > 128 || depth > 8) throw new Error('UI component tree is too large.');
    if (!['column', 'row', 'text', 'button', 'image'].includes(item.type)) throw new Error('Unsupported UI component type.');
    const output: UINode = {type: item.type};
    if (item.type === 'image') {
      if (item.text !== undefined || item.children !== undefined) throw new Error('Images cannot contain text or child controls.');
      output.source = validateUIImage(item.source);
      if (item.alt !== undefined && (typeof item.alt !== 'string' || item.alt.length > 200)) throw new Error('UI image alternative text is too long.');
      output.alt = item.alt ?? '';
      for (const dimension of ['width', 'height'] as const) {
        if (!Number.isInteger(item[dimension]) || item[dimension] < 1 || item[dimension] > 256) throw new Error('UI image display dimensions must be between 1 and 256 pixels.');
        output[dimension] = item[dimension];
      }
      if (item.fit !== undefined && !['contain', 'cover'].includes(item.fit)) throw new Error('Unsupported UI image fit.');
      output.fit = item.fit ?? 'contain';
    } else if (['source', 'alt', 'width', 'height', 'fit'].some(key => item[key] !== undefined)) throw new Error('Artwork properties are available only on images.');
    if (item.text !== undefined) {
      if (typeof item.text !== 'string' || item.text.length > 500) throw new Error('UI text is too long.');
      output.text = item.text;
    }
    if (item.type === 'button') {
      if (insideButton) throw new Error('UI buttons cannot contain another button.');
      if (!actions.includes(item.action) || !['menu', 'start'].includes(slot) || (slot === 'start' && item.action !== 'start')) throw new Error('Action is not allowed in this UI slot.');
      output.action = item.action;
    } else if (item.action !== undefined) throw new Error('Only buttons may declare actions.');
    if (item.children !== undefined) {
      if (!['row', 'column', 'button'].includes(item.type) || !Array.isArray(item.children)) throw new Error('Only containers and buttons may have children.');
      output.children = item.children.map((child: unknown) => node(child, slot, depth + 1, insideButton || item.type === 'button'));
    }
    if (item.layout !== undefined) {
      if (!['row', 'column'].includes(item.type)) throw new Error('UI layout is available only on row and column containers.');
      const layout = object(item.layout); keys(layout, ['align', 'justify', 'wrap']);
      if (layout.align !== undefined && !['start', 'center', 'end', 'stretch'].includes(layout.align) ||
          layout.justify !== undefined && !['start', 'center', 'end', 'space-between'].includes(layout.justify) ||
          layout.wrap !== undefined && (typeof layout.wrap !== 'boolean' || item.type !== 'row')) throw new Error('Invalid UI container alignment or wrapping.');
      output.layout = {...layout};
    }
    if (item.style !== undefined) output.style = style(item.style);
    return output;
  };
  const output = structuredClone(defaultPresentation);
  output.name = input.name;
  if (input.theme) Object.assign(output.theme, style(input.theme));
  if (input.components) {
    const components = object(input.components); keys(components, slots);
    for (const [key, value] of Object.entries(components)) {
      const component = object(value); keys(component, ['style', 'content', 'parts', 'layout', 'listLayout', 'placement']);
      const componentStyle = (value: unknown) => {
        const result = style(value);
        if (key === 'virtualControls' && ('padding' in result || 'gap' in result)) throw new Error('Virtual control appearance cannot change hitbox padding or spacing.');
        return result;
      };
      if (key === 'stageOverlay' && component.content !== undefined) throw new Error('Extension overlay content remains extension-owned; use stage content for passive decorations.');
      const result: UIComponent = {
        ...(component.style ? {style: componentStyle(component.style)} : {}),
        ...(component.content ? {content: node(component.content, key as UISlot)} : {})
      };
      if (component.parts !== undefined) {
        const names = {...nativeUIParts, ...hostUIParts}[key as keyof typeof nativeUIParts | keyof typeof hostUIParts];
        if (!names) throw new Error('This component has no configurable fixed parts.');
        const parts = object(component.parts); keys(parts, [...names]);
        result.parts = Object.fromEntries(Object.entries(parts).map(([name, value]) => [name, componentStyle(value)]));
      }
      if (component.layout !== undefined) {
        if (key !== 'question' && key !== 'monitor') throw new Error('Native layout is available only for question and monitor components.');
        result.layout = validateNativeUIGrid(component.layout, key, !!result.content);
      }
      if (component.listLayout !== undefined) {
        if (key !== 'monitor') throw new Error('List layout is available only for monitor components.');
        result.listLayout = validateNativeUIGrid(component.listLayout, 'monitorList');
      }
      if (component.placement !== undefined) {
        if (key !== 'stage') throw new Error('Placement is available only for passive stage decorations.');
        const rect=object(component.placement);keys(rect,['x','y','width','height']);
        if (!['x','y','width','height'].every(key=>typeof rect[key]==='number'&&Number.isFinite(rect[key])) ||
          rect.x<0 || rect.y<0 || rect.width<=0 || rect.height<=0 || rect.x+rect.width>1 || rect.y+rect.height>1) throw new Error('Stage decoration must stay inside the normalized stage.');
        result.placement={x:rect.x,y:rect.y,width:rect.width,height:rect.height};
      }
      output.components[key as UISlot] = result;
    }
  }
  return output;
}
