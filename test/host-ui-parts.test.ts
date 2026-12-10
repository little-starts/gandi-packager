import {describe, expect, it} from 'vitest';
import {validatePresentation} from '../packages/core/src/presentation';
import {hostUIParts} from '../packages/core/src/host-ui-parts';

describe('untrusted host control appearance', () => {
  it('accepts and detaches all fixed host targets without executable selectors', () => {
    const components = Object.fromEntries(Object.entries(hostUIParts).map(([slot, names]) => [slot, {parts: Object.fromEntries(names.map(name => [name, {background: '#123456', foreground: '#ffffff', fontSize: 14}]))}]));
    const result = validatePresentation({version: 1, name: 'Host controls', components});
    components.menu.parts.pause.foreground = '#000000';
    expect(result.components.menu?.parts?.pause?.foreground).toBe('#ffffff');
    for (const [slot, names] of Object.entries(hostUIParts)) expect(Object.keys(result.components[slot as keyof typeof hostUIParts]!.parts!)).toEqual(names);
  });
  it.each([
    {menu: {parts: {account: {foreground: '#ffffff'}}}},
    {menu: {parts: {'body input': {foreground: '#ffffff'}}}},
    {menu: {parts: {pause: {position: 'fixed'}}}},
    {loading: {parts: {progress: {accent: 'url(https://example.invalid)'}}}},
    {start: {parts: {button: {fontSize: 200}}}},
    {licenses: {parts: {close: {onclick: 'steal()'}}}},
    {login: {parts: {input: {foreground: '#ffffff'}}}},
    {menuToggle: {content: {type: 'button', action: 'login'}}},
    {menuToggle: {content: {type: 'input'}}},
    {menuToggle: {content: {type: 'text', text: 'Menu'}, parts: {button: {padding: 0}}}},
    {menuToggle: {layout: {areas: [['prompt', 'input', 'submit']]}}}
  ])('rejects unknown targets, arbitrary CSS and controls in passive toggles: %j', components => {
    expect(() => validatePresentation({version: 1, name: 'Invalid host appearance', components})).toThrow();
  });
  it('keeps a passive menu label literal and preserves the default component boundary', () => {
    const content = {type: 'row', children: [{type: 'text', text: '<input onfocus="steal()">'}]};
    const value = validatePresentation({version: 1, name: 'Menu label', components: {menuToggle: {content, style: {background: '#123456'}}}});
    content.children[0].text = 'Changed';
    expect(value.components.menuToggle?.content?.children?.[0].text).toBe('<input onfocus="steal()">');
    expect(validatePresentation({version: 1, name: 'Default'}).components).toEqual({});
  });
});
