import {expect,it} from 'vitest';
import {validatePresentation} from '../packages/core/src/presentation';
import {gandiLayoutCSS} from '../packages/player/src/gandi-layout';
import example from '../examples/stage-media.json';

it('accepts passive stage content and styles fixed media elements without URLs or new controls',()=>{
  const input=structuredClone(example),value=validatePresentation(input),css=gandiLayoutCSS(value);
  expect(css).toContain('[data-bp-stage-overlay-theme] .bp-extension-overlays > .stage-overlay video{');
  expect(css).toContain('background-color:#176475!important;border-radius:18px;padding:6px;');
  expect(css).toContain('.stage-overlay img{');
  expect(css).toContain('.stage-overlay iframe{');
  expect(css).not.toContain('pointer-events:');
  expect(css).not.toContain('position:');
  expect(css).toContain('left:25%;top:0%;width:65%;height:12%;overflow:hidden');
  input.components.stageOverlay.parts.video.radius=0;
  expect(value.components.stageOverlay?.parts?.video?.radius).toBe(18);
  input.components.stage.placement.x=0;
  expect(value.components.stage?.placement?.x).toBe(.25);
});

it.each([
  {stage:{content:{type:'button',text:'Login',action:'login'}}},
  {stage:{content:{type:'input'}}},
  {stage:{content:{type:'video',src:'https://example.invalid'}}},
  {stage:{parts:{video:{radius:1}}}},
  {stageOverlay:{content:{type:'text',text:'Cannot insert into extension-owned UI'}}},
  {stageOverlay:{layout:{areas:[['video']]}}},
  {stageOverlay:{listLayout:{areas:[['video']]}}},
  {stageOverlay:{parts:{'input[type=password]':{background:'#ffffff'}}}},
  {stageOverlay:{parts:{video:{background:'url(https://example.invalid)'}}}},
  {stageOverlay:{parts:{video:{objectFit:'cover'}}}},
  {stageOverlay:{parts:{video:{position:'fixed'}}}},
  {stageOverlay:{parts:{video:{radius:Infinity}}}},
  {stageOverlay:{parts:{video:{radius:33}}}},
  {stageOverlay:{parts:{input:{foreground:'#ffffff'}}}},
  {login:{parts:{video:{radius:10}}}},
  {monitor:{parts:{video:{radius:10}}}},
  {question:{parts:{frame:{radius:10}}}}
])('rejects executable, injected, misplaced or out-of-bounds stage/media data: %j',components=>{
  expect(()=>validatePresentation({version:1,name:'Invalid',components})).toThrow();
});

it.each([
  {stage:{placement:{x:-.1,y:0,width:.5,height:.5}}},
  {stage:{placement:{x:0,y:0,width:0,height:.5}}},
  {stage:{placement:{x:0,y:0,width:1,height:1.01}}},
  {stage:{placement:{x:.8,y:0,width:.5,height:.5}}},
  {stage:{placement:{x:0,y:NaN,width:.5,height:.5}}},
  {stage:{placement:{x:'25%',y:0,width:.5,height:.5}}},
  {stage:{placement:{x:0,y:0,width:.5,height:.5,zIndex:999}}},
  ...['stageOverlay','login','monitor','question','menu'].map(slot=>({[slot]:{placement:{x:0,y:0,width:1,height:1}}}))
])('rejects misplaced, injected or out-of-stage decorative rectangles: %j',components=>{
  expect(()=>validatePresentation({version:1,name:'Invalid placement',components})).toThrow();
});
