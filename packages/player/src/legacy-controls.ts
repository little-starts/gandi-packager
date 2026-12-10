import template from './controls/controls.html?raw';
import menuIcon from './controls/menu.svg?raw';
import closeIcon from './controls/close.svg?raw';
import restartIcon from './controls/restart.svg?raw';
import pauseIcon from './controls/pause.svg?raw';
import playIcon from './controls/play.svg?raw';
import enterIcon from './controls/fullscreenEnter.svg?raw';
import exitIcon from './controls/fullscreenExit.svg?raw';
import './controls/controls.css';
import './legacy-controls.css';

// Only build-time, attributed source assets are parsed here, never uploaded UI data.
export function legacyControls(action: (action: string) => void) {
  const parser = new DOMParser();
  const menu = document.adoptNode(parser.parseFromString(template, 'text/html').body.firstElementChild!) as HTMLElement;
  const get = (id: string) => menu.querySelector<HTMLButtonElement>(`#${id}`)!;
  const icon = (source: string) => {
    const svg = document.adoptNode(parser.parseFromString(source, 'image/svg+xml').documentElement);
    svg.setAttribute('aria-hidden', 'true'); return svg;
  };
  const decorate = (id: string, icons: string[], command?: string) => {
    const button = get(id); button.type = 'button';
    // Original markup has text placeholders alongside the labels. Keep its labels/nodes.
    for (const child of [...button.childNodes]) if (child.nodeType === Node.TEXT_NODE) child.remove();
    button.prepend(...icons.map(icon));
    if (command) {button.dataset.action = command; button.onclick = () => action(command);}
    return button;
  };
  const toggle = decorate('menuBtn', [menuIcon]); toggle.setAttribute('aria-label', '游戏菜单');
  const close = decorate('closeBtn', [closeIcon]); close.setAttribute('aria-label', '收起菜单');
  decorate('restartBtn', [restartIcon], 'start');
  const pause = decorate('pauseBtn', [pauseIcon, playIcon], 'pause');
  const fullscreen = decorate('fullscreenBtn', [enterIcon, exitIcon], 'fullscreen');
  const panel = menu.querySelector<HTMLElement>('#drawer')!;
  panel.classList.add('host-menu-panel'); panel.hidden = true;
  panel.setAttribute('role', 'group'); panel.setAttribute('aria-label', '游戏控制');
  const update = (paused: boolean) => {
    for (const [selector, hidden] of [['.pause-icon,.pause-text', paused], ['.play-icon,.play-text', !paused]] as const) {
      pause.querySelectorAll(selector).forEach(node => node.classList.toggle('hidden', hidden));
    }
    const full = !!document.fullscreenElement;
    fullscreen.querySelectorAll('.enter-fullscreen-icon,.enter-fullscreen-text').forEach(node => node.classList.toggle('hidden', full));
    fullscreen.querySelectorAll('.exit-fullscreen-icon,.exit-fullscreen-text').forEach(node => node.classList.toggle('hidden', !full));
  };
  return {menu, toggle, panel, close, update};
}
