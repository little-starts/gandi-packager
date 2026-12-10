import {readFileSync} from 'node:fs';
import {expect,it} from 'vitest';
// @ts-expect-error Build modules are plain JavaScript.
import {isolateStageTheme} from '../packages/gandi-runtime/build/stage-theme.mjs';

it('keeps portal theme tokens but isolates editor defaults from project HTML',()=>{
  const css=isolateStageTheme(`:root,:root[data-theme='dark']{--g-text:white;color-scheme:dark}
  body{font-family:var(--g-font);color:white;background:black;padding:8px}
  html,body,#root{height:100%;overflow:hidden}*{box-sizing:border-box}
  input,button{font-family:inherit}@supports(display:grid){::-webkit-scrollbar{width:8px}}
  @keyframes spin{from{opacity:0}to{opacity:1}}`);
  expect(css).toContain(':root');expect(css).toContain('--g-text:white');
  expect(css).toContain('.gandi-stage-ui input');expect(css).toContain('.gandi-stage-ui button');
  expect(css).not.toContain('background:black');expect(css).not.toContain('padding:8px');
  expect(css).not.toContain('height:100%');expect(css).not.toContain('overflow:hidden');
  expect(css).not.toMatch(/\.gandi-stage-ui \.gandi-stage-ui/);
  expect(css).toContain('from{opacity:0}');
});
it('styles player-owned buttons without changing extension-created buttons',()=>{
  const css=readFileSync(new URL('../packages/player/src/player.css',import.meta.url),'utf8');
  expect(css).not.toMatch(/(?:^|})button(?=[:{])/);
  expect(css).toContain('.bp-toolbar button');expect(css).toContain('color-scheme:light');
  expect(css).toContain('.bp-stage-canvas{');expect(css).not.toContain('.bp-stage canvas{');
  expect(css).not.toContain('.bp-stage:fullscreen canvas{');
});
