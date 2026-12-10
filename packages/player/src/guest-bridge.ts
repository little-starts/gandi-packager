/** One scoped channel, created by the parent; no account data ever crosses it. */
export function guestBridge(command: (type: string, value?: boolean) => void) {
  let port: MessagePort | undefined;
  let last: Record<string, unknown> = {type: 'state', state: 'loading'};
  const connect = (event: MessageEvent) => {
    if (event.source !== parent || event.data?.type !== 'block-player-connect' || event.data?.version !== 1 || event.ports.length !== 1 || port) return;
    port = event.ports[0];
    port.onmessage = ({data}) => {
      if (!data || typeof data !== 'object') return;
      if (['start', 'stop', 'release-input'].includes(data.type)) command(data.type);
      else if (['pause','freeze-stage'].includes(data.type) && typeof data.value === 'boolean') command(data.type, data.value);
    };
    port.start(); port.postMessage(last);
    removeEventListener('message', connect);
  };
  addEventListener('message', connect);
  parent.postMessage({type: 'block-player-listening'}, '*');
  return {
    state(state: string, message = '', progress?: number) {last = {type: 'state', state, message: message.slice(0, 500), ...(typeof progress === 'number' && Number.isFinite(progress) && progress >= 0 && progress <= 1 ? {progress} : {})}; port?.postMessage(last);},
    stopped() {port?.postMessage({type:'project-stopped'});},
    running() {port?.postMessage({type:'project-running'});},
    dispose() {removeEventListener('message', connect); port?.close();}
  };
}
