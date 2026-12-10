import type {Presentation, UIComponent} from '@gandi-packager/core';
import {applyStyle, renderComponent} from './ui-components';

/** Keep trusted controls/handlers; only their finite appearance targets change. */
export function applyMenuAppearance(presentation: Presentation, targets: {
  panel: HTMLElement; title: HTMLElement; toggle: HTMLButtonElement; close?: HTMLButtonElement;
}) {
  const component = presentation.components.menu;
  if (component?.style) applyStyle(targets.panel, component.style);
  applyStyle(targets.panel, component?.parts?.panel);
  applyStyle(targets.title, component?.parts?.title);
  if (targets.close) applyStyle(targets.close, component?.parts?.close);
  for (const action of ['start', 'pause', 'stop', 'fullscreen', 'licenses'] as const)
    for (const button of targets.panel.querySelectorAll<HTMLElement>(`button[data-action="${action}"]`)) {
      const style = component?.parts?.[action]; applyStyle(button, style);
      // The attributed original drawer has explicit label and icon colors.
      // Recolor those existing descendants only when a part requests it.
      for (const label of button.querySelectorAll<HTMLElement>('p'))
        applyStyle(label, {foreground: style?.foreground, fontSize: style?.fontSize});
      if (style?.foreground) for (const path of button.querySelectorAll<SVGElement>('svg [fill="white"]')) path.style.fill = style.foreground;
    }
  const toggle = presentation.components.menuToggle;
  applyStyle(targets.toggle, toggle?.style);
  if (toggle?.content) {
    const decoration = renderComponent(toggle.content, () => {});
    decoration.classList.add('bp-menu-artwork');
    targets.toggle.replaceChildren(decoration);
  }
}

export function applyLoadingAppearance(component: UIComponent | undefined, targets: Record<
  'background' | 'intro' | 'mark' | 'title' | 'footer' | 'tip' | 'progress', HTMLElement
>) {
  for (const part of Object.keys(targets) as (keyof typeof targets)[])
    applyStyle(targets[part], component?.parts?.[part]);
  // Native progress and the authored spinner do not read the generic accent variable.
  if (component?.parts?.progress?.accent) targets.progress.style.accentColor = component.parts.progress.accent;
  if (component?.parts?.mark?.accent) {
    targets.mark.style.borderTopColor = component.parts.mark.accent;
    targets.mark.style.borderBottomColor = component.parts.mark.accent;
  }
}
