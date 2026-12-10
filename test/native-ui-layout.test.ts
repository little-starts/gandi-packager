import {expect, it} from 'vitest';
import {validatePresentation} from '../packages/core/src/presentation';
import {gandiLayoutCSS} from '../packages/player/src/gandi-layout';
import example from '../examples/native-layout.json';

it('keeps original-control layout data detached and compiles only fixed selectors', () => {
  const input=structuredClone(example),value=validatePresentation(input);
  const css=gandiLayoutCSS(value);
  expect(css).toContain('grid-template-areas:"decoration decoration" "prompt prompt" "submit input"');
  expect(css).toContain('.stage-question-row{display:contents}');
  expect(css).toContain('gap:var(--bp-question-gap)');
  expect(css).toContain('grid-template-rows:auto minmax(0,1fr) auto');
  expect(css).toContain('background-color:#fff8e8!important;');
  expect(css).not.toContain('position:');
  input.components.question.layout.areas[0][0]='input';
  input.components.monitor.parts.listInput.foreground='#000000';
  expect(value.components.question?.layout?.areas[0][0]).toBe('decoration');
  expect(value.components.monitor?.parts?.listInput?.foreground).toBe('#243447');
  expect(gandiLayoutCSS(validatePresentation({version:1,name:'Default'}))).toBe('');
});

it.each([
  {layout:{areas:[['prompt','input','submit','unknown']]}},
  {layout:{areas:[['prompt','input'],['submit']]}},
  {layout:{areas:[['prompt','input'],['submit','prompt']]}},
  {layout:{areas:[['prompt','input']]}},
  {layout:{areas:[['prompt','input','submit']],columns:[1]}},
  {layout:{areas:[['prompt','input','submit']],columns:[1,0,1]}},
  {layout:{areas:[['prompt','input','submit']],columns:[1,Infinity,1]}},
  {layout:{areas:[['prompt','input','submit']],columns:[1,'1fr',1]}},
  {layout:{areas:[['prompt','input','submit']],css:'display:none'}},
  {layout:{areas:[['prompt','input','submit']],parent:'host'}},
  {layout:{areas:[['prompt','input','submit']],columns:[1,1000,1]}},
  {layout:{areas:Array.from({length:7},()=>['prompt','input','submit'])}},
  {content:{type:'text',text:'Required decoration'},layout:{areas:[['prompt','input','submit']]}},
  {parts:{input:{background:'url(https://example.invalid)'}}},
  {parts:{input:{position:'fixed'}}},
  {parts:{account:{foreground:'#ffffff'}}},
  {parts:{'.host-game':{padding:0}}},
  {listLayout:{areas:[['header','rows','footer']]}}
])('rejects unsafe, omitted, disconnected or out-of-bounds question parts: %j',patch=>{
  expect(()=>validatePresentation({version:1,name:'Invalid',components:{question:patch}})).toThrow();
});

it('requires original scalar/list controls and rejects native layouts on account or host surfaces',()=>{
  for(const patch of [
    {layout:{areas:[['value','label']]}},
    {listLayout:{areas:[['header','rows']]}},
    {listLayout:{areas:[['header','rows','footer','input']]}},
    {parts:{input:{background:'#ffffff'}}}
  ])expect(()=>validatePresentation({version:1,name:'Invalid monitor',components:{monitor:patch}})).toThrow();
  for(const slot of ['login','menu','start','loading','toast','licenses','error','monitorRange','contextMenu']){
    for(const property of ['layout','listLayout',...(['login','toast','monitorRange','contextMenu'].includes(slot)?['parts']:[])]){
      expect(()=>validatePresentation({version:1,name:'Wrong layer',components:{[slot]:{[property]:property==='parts'?{}:{areas:[['prompt','input','submit']]}}}})).toThrow();
    }
  }
});

it('accepts rectangular spans and holes without permitting CSS text',()=>{
  const value=validatePresentation({version:1,name:'Spans',components:{question:{layout:{areas:[['prompt','prompt','prompt'],['submit','.','input']],columns:[1,.25,4]}}}});
  expect(gandiLayoutCSS(value)).toContain('"submit . input"');
  expect(()=>validatePresentation({version:1,name:'Injected',components:{question:{layout:{areas:[['prompt','input','submit";position:fixed;/*']]}}}})).toThrow();
});
