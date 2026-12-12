import {createGandiDriver} from './index';
import type {GandiIntegrationContext,GandiIntegration} from './driver';
import type {PlayerSession} from '@gandi-packager/player';

export interface CompilerResources {
  /** Read only collected package bytes. No host requests or identity are exposed. */
  read(path: string): Promise<ArrayBuffer>;
}
export interface AuthoringCompilerOptions {
  /** Trusted build-time integration, never executable code selected by project data. */
  setup?(context: GandiIntegrationContext, resources: CompilerResources): GandiIntegration;
}

/** Install a one-shot compiler in an opaque frame, without game input or a scheduler. */
export function installAuthoringCompiler(options: AuthoringCompilerOptions = {}) {
  let connected = false;
  addEventListener('message', function connect(event: MessageEvent) {
    if (connected || event.source !== parent || event.data !== 'gandi-compiler-tool' || event.ports.length !== 1) return;
    connected = true;removeEventListener('message', connect);
    const port = event.ports[0];
    let busy = false;
    port.onmessage = async event => {
      if (busy) return;
      busy = true;
      let session: PlayerSession | undefined;
      let stage: HTMLDivElement | undefined;
      try {
        const {bytes, runtime, player, resources = []} = event.data;
        if (!(bytes instanceof Uint8Array) || !Array.isArray(resources)) throw new Error('Compiler requires project and resource bytes.');
        const files = new Map<string,Uint8Array>();
        for (const file of resources) {
          if (typeof file?.path !== 'string' || !(file.data instanceof Uint8Array) || files.has(file.path)) throw new Error('Invalid compiler resource.');
          files.set(file.path,file.data);
        }
        const reader: CompilerResources = {async read(path) {
          const data = files.get(path);
          if (!data) throw new Error('Resource is not packaged.');
          return new Uint8Array(data).buffer;
        }};
        // Extensions may attach UI to renderer.canvas.parentNode during their
        // constructor. Give compilation a real stage in its disposable frame.
        stage = document.createElement('div');
        stage.dataset.bpStageSurface = '';
        Object.assign(stage.style,{position:'relative',width:`${player.width}px`,height:`${player.height}px`});
        const canvas = document.createElement('canvas'), overlays = document.createElement('div');
        overlays.dataset.bpStageMonitors = '';
        Object.assign(overlays.style,{position:'absolute',inset:'0'});
        stage.appendChild(canvas);stage.appendChild(overlays);document.body.appendChild(stage);
        session = createGandiDriver({compileOnly:true,compilerWaiting:waiting=>port.postMessage({waiting}),engineResources:reader,setup:context=>options.setup?.(context,reader) || {}}).create(canvas,overlays, {
          schemaVersion:1,runtime,player,project:{},notices:''
        });
        await session.load(bytes,message=>port.postMessage({progress:message}));
        port.postMessage({phase:'serialize'});
        port.postMessage({result:session.compileProject!()});
      } catch(error) {
        port.postMessage({error:error instanceof Error ? error.message : String(error)});
      } finally {
        try {session?.dispose();} finally {stage?.remove();port.close();}
      }
    };
    port.start();port.postMessage({ready:true});
  });
}
