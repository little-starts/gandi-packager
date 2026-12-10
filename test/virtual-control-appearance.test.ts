import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {expect, it} from 'vitest';
import {unzipSync} from 'fflate';
import {createPackager, defaultPlayerOptions, parsePackagerSettings, serializePackagerSettings, sha256, validatePresentation, type RuntimeBundle} from '../packages/core/src';
import {gandiLayoutCSS} from '../packages/player/src/gandi-layout';
import {VirtualControls} from '../packages/player/src/VirtualControls';
import {ControlInput} from '../packages/player/src/control-input';
import example from '../examples/virtual-controls.json';

it('accepts detached passive artwork and every named part without selecting custom login', () => {
  const input = structuredClone(example), presentation = validatePresentation(input);
  input.components.virtualControls.parts.knob.background = '#000000';
  expect(presentation.components.virtualControls?.parts?.knob?.background).toBe('#bcecf0');
  expect(presentation.components.virtualControls?.content?.children?.map(node => node.text)).toEqual(['{label}', '{value}']);
});

it.each([
  {content: {type: 'button', action: 'login'}},
  {content: {type: 'input'}},
  {content: {type: 'text', text: 'x', onclick: 'read()'}},
  {parts: {'body input': {foreground: '#ffffff'}}},
  {parts: {button: {width: 100}}},
  {parts: {knob: {transform: 'translate(10px)'}}},
  {style: {padding: 32}},
  {parts: {button: {padding: 32}}},
  {parts: {joystick: {gap: 32}}},
  {parts: {pressedButton: {background: 'url(https://example.invalid)'}}},
  {parts: {password: {foreground: '#ffffff'}}},
  {layout: {areas: [['input', 'submit']]}},
  {placement: {x: 0, y: 0, width: 1, height: 1}}
])('rejects actions, account fields and attempts to change virtual control hitboxes: %j', component => {
  expect(() => validatePresentation({version: 1, name: 'Rejected virtual appearance', components: {virtualControls: component}})).toThrow();
});

it('compiles original control states into scoped styles without changing position, size or transform', () => {
  const css = gandiLayoutCSS(validatePresentation(example));
  expect(css).toContain('[data-bp-virtual-controls-theme] .bp-stage > .bp-virtual-controls > .bp-virtual-control.bp-held:not(.bp-joystick){background-color:#168b97!important;color:#ffffff;}');
  expect(css).toContain('> .bp-joystick.bp-held > .bp-joystick-knob{background-color:#35bbc8!important;}');
  expect(css).toContain('> .bp-joystick{background-image:none}');
  expect(css).not.toMatch(/(?:^|[;{])(?:position|width|height|left|right|bottom|top|transform|pointer-events|display|padding|gap):/);
  expect(gandiLayoutCSS(validatePresentation({version: 1, name: 'Default'}))).toBe('');
});

it('keeps original virtual labels, accessible keys and geometry in the React control tree', () => {
  const controls = [{value: 'space', x: 40, y: 50, r: 20, slot: 'right' as const}, {value: 'joystick-left', x: 80, y: 80, r: 50, slot: 'left' as const}];
  const html = renderToStaticMarkup(createElement(VirtualControls, {state: {controls, visible: true}, settings: {source: 'custom', visibility: 'always', controls}, input: new ControlInput(() => {}), epoch: 0}));
  expect(html).toContain('data-control="space" aria-label="space" tabindex="-1" style="right:20px;bottom:30px;width:40px;height:40px"');
  expect(html).toContain('class="bp-virtual-control-label">␣</span>');
  expect(html).toContain('class="bp-joystick-knob" style="transform:translate(0px,0px)"');
  expect(html).not.toMatch(/<(input|textarea|iframe|form)\b/);
});

it('round-trips the slot through settings and all three real SDK output layouts without launching a browser', async () => {
  const presentation = validatePresentation(example);
  const saved = serializePackagerSettings({player: defaultPlayerOptions, target: 'html', desktop: {packageName: 'Virtual-theme'}, presentation});
  expect(parsePackagerSettings(saved).presentation).toEqual(presentation);
  const script = new TextEncoder().encode('/* Authored virtual control runtime. */');
  const runtime: RuntimeBundle = {manifest: {schemaVersion: 1, id: 'scratch', version: 'fixture', entry: 'runtime.js', files: [{path: 'runtime.js', sha256: await sha256(script)}], capabilities: [], distribution: 'verified', notices: 'Authored fixture'}, files: [{path: 'runtime.js', data: script}]};
  const api = createPackager({runtimes: [{id: 'scratch', load: async () => runtime}]});
  const prepared = await api.prepare(await api.inspect(new TextEncoder().encode(JSON.stringify({targets: [{isStage: true}]}))), {runtime: 'scratch', presentation});
  for (const target of ['html', 'zip', 'zip-one-asset']) {
    const output = await api.export(prepared, target);
    const html = new TextDecoder().decode(target === 'html' ? output.data : unzipSync(output.data)['index.html']);
    expect(html).toContain('"virtualControls":');
    expect(html).toContain('"pressedKnob":{"background":"#35bbc8"}');
  }
});
