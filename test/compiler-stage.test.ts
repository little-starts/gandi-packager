import {afterEach,expect,it,vi} from 'vitest';
import {installAuthoringCompiler} from '../packages/gandi-runtime/src/compiler';

const {create}=vi.hoisted(()=>({create:vi.fn()}));
vi.mock('../packages/gandi-runtime/src/index',()=>({createGandiDriver:()=>({create})}));
afterEach(()=>{vi.unstubAllGlobals();vi.clearAllMocks();});

class Element {
  parentNode:Element|null=null;
  children:Element[]=[];
  style:Record<string,string>={};
  dataset:Record<string,string>={};
  constructor(readonly tagName:string,readonly root=false){}
  get isConnected():boolean{return this.root || !!this.parentNode?.isConnected;}
  appendChild(child:Element){child.remove();this.children.push(child);child.parentNode=this;return child;}
  remove(){if(this.parentNode){const siblings=this.parentNode.children;siblings.splice(siblings.indexOf(this),1);this.parentNode=null;}}
}

it.each(['success','load failure','create failure'])('mounts the compiler stage before extension initialization and cleans it after %s',async outcome=>{
  const body=new Element('body',true),parent={},port={onmessage:undefined as any,start:vi.fn(),postMessage:vi.fn(),close:vi.fn()};
  let connect!:(event:unknown)=>void,stage!:Element,canvas!:Element;
  vi.stubGlobal('parent',parent);vi.stubGlobal('document',{body,createElement:(tag:string)=>new Element(tag)});
  vi.stubGlobal('addEventListener',(_type:string,listener:typeof connect)=>{connect=listener;});vi.stubGlobal('removeEventListener',vi.fn());
  const session={load:vi.fn(async()=>{
    // The same DOM operation used by performance/overlay extensions.
    canvas.parentNode!.appendChild(new Element('extension-panel'));
    if(outcome==='load failure')throw new Error('Extension constructor failed');
  }),compileProject:vi.fn(()=>({json:'{}',files:[]})),dispose:vi.fn(()=>{expect(stage.isConnected).toBe(true);})};
  create.mockImplementation((surface:Element,overlays:Element)=>{
    canvas=surface;stage=surface.parentNode!;
    expect(stage).not.toBeNull();expect(stage.isConnected).toBe(true);
    expect(stage.parentNode).toBe(body);expect(overlays.parentNode).toBe(stage);
    expect(stage.dataset).toHaveProperty('bpStageSurface');expect(overlays.dataset).toHaveProperty('bpStageMonitors');
    expect(stage.style).toMatchObject({width:'640px',height:'360px'});
    if(outcome==='create failure')throw new Error('Driver creation failed');
    return session;
  });
  installAuthoringCompiler();connect({source:parent,data:'gandi-compiler-tool',ports:[port]});
  await port.onmessage({data:{bytes:new Uint8Array(),resources:[],runtime:{id:'fixture'},player:{width:640,height:360}}});
  expect(create).toHaveBeenCalledOnce();expect(body.children).toHaveLength(0);expect(stage.isConnected).toBe(false);expect(port.close).toHaveBeenCalledOnce();
  if(outcome==='success'){
    expect(port.postMessage).toHaveBeenCalledWith({result:{json:'{}',files:[]}});expect(session.dispose).toHaveBeenCalledOnce();
  }else{
    expect(port.postMessage).toHaveBeenCalledWith({error:outcome==='load failure'?'Extension constructor failed':'Driver creation failed'});
    expect(session.compileProject).not.toHaveBeenCalled();expect(session.dispose).toHaveBeenCalledTimes(outcome==='load failure'?1:0);
  }
});
