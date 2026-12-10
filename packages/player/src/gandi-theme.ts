import type {Presentation, UINode, UIStyle} from '@gandi-packager/core';
import {renderComponent} from './ui-components';
import {gandiLayoutCSS} from './gandi-layout';
import css from './gandi-theme.css?inline';

/** Appearance adapter only: the pinned GUI retains its controls and VM handlers. */
export function installGandiTheme(presentation?: Presentation) {
  const root=document.documentElement;
  const slots=['question','monitor','contextMenu','toast','monitorRange','stage','stageOverlay','virtualControls'] as const;
  const enabled=slots.filter(slot=>presentation?.components[slot]);
  if(!presentation || !enabled.length)return ()=>{};
  const sheet=document.createElement('style');sheet.textContent=css+gandiLayoutCSS(presentation);document.head.append(sheet);
  const cssName=(name:string)=>name.replace(/[A-Z]/g,letter=>`-${letter.toLowerCase()}`);
  for(const slot of enabled){
    // Extension layers cover the whole stage by default. Do not make their
    // transparent surface opaque or shift their coordinates through theme defaults.
    const style=slot==='stageOverlay'?{
      foreground:presentation.theme.foreground,fontSize:presentation.theme.fontSize,accent:presentation.theme.accent,
      ...presentation.components[slot]!.style
    }:{...presentation.theme,...presentation.components[slot]!.style};
    root.setAttribute(`data-bp-${cssName(slot)}-theme`,'');
    for(const [key,value] of Object.entries(style)){
      if(value!==undefined)root.style.setProperty(`--bp-${cssName(slot)}-${cssName(key)}`,typeof value==='number'?`${value}px`:value);
    }
  }
  const decorated=enabled.filter(slot=>presentation.components[slot]?.content);
  const bindings=new Map<string,Set<string>>();
  for(const slot of decorated){
    const names=new Set<string>();
    const visit=(node:UINode)=>{for(const match of node.text?.matchAll(/\{(question|label|value|message)\}/g) || [])names.add(match[1]);node.children?.forEach(visit);};
    visit(presentation.components[slot]!.content!);bindings.set(slot,names);
  }
  const entries=new Map<HTMLElement,{node:HTMLElement;key:string}>();
  // The original portal measures itself before passive decorations are attached.
  // Ask its existing resize handler to place it again when its size changes.
  const menuSizes=new ResizeObserver(()=>window.dispatchEvent(new Event('resize')));
  // Context menus and toasts are original React portals into the guest body.
  // They cannot be selected through .gandi-stage-ui, and never enter the host.
  const selectors={question:'.gandi-stage-ui > .stage-question',monitor:'.gandi-stage-ui .monitor',contextMenu:'body > .context-menu',toast:'.toast-stack > .toast',monitorRange:'.gandi-stage-ui .monitor-range',stage:'.bp-stage',stageOverlay:'.bp-extension-overlays > .stage-overlay',virtualControls:'.bp-stage > .bp-virtual-controls > .bp-virtual-control'};
  const fields: Record<typeof slots[number], Record<string,string>> = {
    question:{question:'.stage-question-ask'},
    monitor:{label:'.monitor-label,.monitor-list-head',value:'.monitor-value,.monitor-large,.monitor-list-rows'},
    contextMenu:{label:'.context-menu-label'},
    toast:{message:'.toast-text'},
    monitorRange:{label:'.monitor-range-head'},
    stage:{},stageOverlay:{},virtualControls:{label:'.bp-virtual-control-label'}
  };
  let disposed=false;
  const refresh=()=>{
    if(disposed)return;
    for(const [element,entry] of entries)if(!element.isConnected){menuSizes.unobserve(element);entry.node.remove();entries.delete(element);}
    for(const slot of decorated)for(const element of document.querySelectorAll<HTMLElement>(selectors[slot])){
      const values:Record<string,string>={};
      for(const [name,selector] of Object.entries(fields[slot]))if(bindings.get(slot)!.has(name))
        values[name]=(element.querySelector(selector)?.textContent || '').slice(0,500);
      if(slot==='virtualControls') {
        if(bindings.get(slot)!.has('value'))values.value=(element.dataset.control || '').slice(0,500);
        if(bindings.get(slot)!.has('label') && !values.label)values.label=(element.getAttribute('aria-label') || '').slice(0,500);
      }
      const key=JSON.stringify(values),old=entries.get(element);
      if(old?.key===key && old.node.parentElement===element)continue;
      old?.node.remove();
      const decoration=document.createElement('div');
      decoration.className='bp-stage-decoration';
      decoration.dataset.slot=slot;
      // Decorative components never contain inputs or execute game/account actions.
      decoration.append(renderComponent(presentation.components[slot]!.content!,()=>{},values));
      element.prepend(decoration);entries.set(element,{node:decoration,key});
      if(slot==='contextMenu')menuSizes.observe(element);
    }
  };
  const observer=new MutationObserver(records=>{
    // Ignore our own changes to avoid observing and rebuilding decoration forever.
    if(records.some(record=>{
      const target=record.target instanceof Element?record.target:record.target.parentElement;
      if(target?.closest('.bp-stage-decoration'))return false;
      return record.type==='characterData' || [...record.addedNodes,...record.removedNodes].some(node=>!(node instanceof Element && node.classList.contains('bp-stage-decoration')));
    }))refresh();
  });
  if(decorated.length){observer.observe(document.body,{subtree:true,childList:true,characterData:true});refresh();}
  return ()=>{
    disposed=true;observer.disconnect();menuSizes.disconnect();sheet.remove();
    for(const {node} of entries.values())node.remove();entries.clear();
    for(const slot of enabled){
      root.removeAttribute(`data-bp-${cssName(slot)}-theme`);
      for(const key of Object.keys({...presentation.theme,...presentation.components[slot]!.style}) as (keyof UIStyle)[])
        root.style.removeProperty(`--bp-${cssName(slot)}-${cssName(key)}`);
    }
  };
}
