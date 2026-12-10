import type {Presentation, UINode, UIStyle} from '@gandi-packager/core';
export {default as componentCSS} from './ui-components.css?inline';

export function applyStyle(element: HTMLElement, style: UIStyle = {}) {
  if (style.background) element.style.backgroundColor = style.background;
  if (style.foreground) element.style.color = style.foreground;
  if (style.accent) element.style.setProperty('--accent', style.accent);
  if (style.radius !== undefined) element.style.borderRadius = `${style.radius}px`;
  if (style.fontSize !== undefined) element.style.fontSize = `${style.fontSize}px`;
  if (style.gap !== undefined) element.style.gap = `${style.gap}px`;
  if (style.padding !== undefined) element.style.padding = `${style.padding}px`;
}
export function renderComponent(node: UINode, action: (name: string) => void, values: Record<string, string> = {}): HTMLElement {
  const element = document.createElement(node.type === 'button' ? 'button' : node.type === 'text' ? 'span' : node.type === 'image' ? 'img' : 'div');
  element.className = `ui-${node.type} bp-ui-component`;
  if (element instanceof HTMLImageElement) {
    element.src = node.source!; element.alt = node.alt || ''; element.width = node.width!; element.height = node.height!;
    element.draggable = false; element.decoding = 'async'; element.style.objectFit = node.fit || 'contain';
  }
  if (node.layout) {
    const alignment = (value: string) => value === 'start' || value === 'end' ? `flex-${value}` : value;
    if (node.layout.align) element.style.alignItems = alignment(node.layout.align);
    if (node.layout.justify) element.style.justifyContent = alignment(node.layout.justify);
    if (node.layout.wrap !== undefined) element.style.flexWrap = node.layout.wrap ? 'wrap' : 'nowrap';
  }
  if (node.text) element.textContent = node.text.replace(/\{(question|value|label|progress|message)\}/g, (_, key) => (values[key] || '').slice(0, 500));
  if (node.action) {
    element.dataset.action = node.action;
    element.addEventListener('click', () => action(node.action!));
  }
  applyStyle(element, node.style);
  for (const child of node.children || []) element.append(renderComponent(child, action, values));
  return element;
}
export function themeVariables(presentation?: Presentation) {
  if (!presentation) return;
  const {theme} = presentation;
  document.documentElement.style.setProperty('--accent', theme.accent || '#7865e9');
  document.documentElement.style.setProperty('--surface', theme.background || '#151923');
  document.documentElement.style.setProperty('--foreground', theme.foreground || '#f3f4f8');
  document.documentElement.style.setProperty('--radius', `${theme.radius ?? 12}px`);
}
