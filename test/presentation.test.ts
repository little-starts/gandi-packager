import {describe, expect, it} from 'vitest';
import {defaultPresentation, validatePresentation} from '../packages/core/src/presentation';

describe('untrusted declarative UI', () => {
  it('accepts data-only appearance for portals, range dialogs and host diagnostic surfaces', () => {
    const slots=['contextMenu','toast','monitorRange','error','licenses'];
    const input={version:1,name:'Overlay appearance',components:Object.fromEntries(slots.map(slot=>[slot,{style:{background:'#123456',foreground:'#ffffff',radius:8},content:{type:'text',text:'{message} {label}'}}]))};
    const value=validatePresentation(input);
    expect(Object.keys(value.components)).toEqual(slots);
    input.components.toast.style.background='#000000';
    expect(value.components.toast?.style?.background).toBe('#123456');
    for(const slot of slots){
      expect(()=>validatePresentation({version:1,name:'No actions',components:{[slot]:{content:{type:'button',action:'login'}}}})).toThrow();
      expect(()=>validatePresentation({version:1,name:'No credential fields',components:{[slot]:{content:{type:'input',text:'password'}}}})).toThrow();
    }
  });
  it('returns detached data and rejects unknown top-level properties', () => {
    const input = {version: 1, name: 'Ocean', theme: {accent: '#00aabb'}};
    const result = validatePresentation(input);
    input.theme.accent = '#ffffff';
    expect(result.theme.accent).toBe('#00aabb');
    expect(() => validatePresentation({version: 1, name: 'Rejected', integrations: {}})).toThrow();
  });
  it('has no business login fields or slots', () => {
    expect(defaultPresentation).not.toHaveProperty('loginLayout');
    for (const patch of [{loginLayout: {}}, {loginFields: {}}, {loginMethods: {}}, {components: {login: {style: {}}}}])
      expect(() => validatePresentation({version: 1, name: 'Old login', ...patch})).toThrow();
  });
  it.each([
    {theme: {background: 'url(https://example.invalid)'}},
    {html: '<input>'},
    {components: {menu: {content: {type: 'button', action: 'eval', text: 'Run'}}}},
    {components: {question: {content: {type: 'input'}}}},
    {components: {menu: {content: {type: 'text', onclick: 'steal()'}}}},
  ])('rejects executable content: %j', patch => {
    expect(() => validatePresentation({version: 1, name: 'Rejected', ...patch})).toThrow();
  });
  it('rejects excessive component nesting', () => {
    let content: any = {type: 'text', text: 'end'};
    for (let i = 0; i < 10; i++) content = {type: 'column', children: [content]};
    expect(() => validatePresentation({version: 1, name: 'Deep', components: {menu: {content}}})).toThrow();
  });
});
