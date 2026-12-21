import {expect, it, vi} from 'vitest';
import {bridgeJSON, type BridgeCall, type BridgeEvent, type BridgeResult} from '../packages/core/src/bridge-v2';
import {createBridgeSession, serveBridgeV2} from '../packages/player/src/bridge-v2-host';
import {createBridgeV2Client} from '../packages/player/src/bridge-v2-client';

function fixture(invoke = vi.fn(async (_call: BridgeCall, _signal: AbortSignal): Promise<Omit<BridgeResult, 'requestId'>> => ({status: 'success'}))) {
  return {invoke, host: createBridgeSession({stage: {width: 640, height: 360}, visible: true,
    capabilities: {fullscreen: true, orientation: false, close: true}, invoke})};
}

it('connects over a real port and takes snapshots with app-control capabilities only', async () => {
  const {host} = fixture(), channel = new MessageChannel(), client = createBridgeV2Client(), events: BridgeEvent[] = [];
  const stop = serveBridgeV2(channel.port1, host); client.connect(channel.port2); client.api.subscribe(event => events.push(event));
  try {
    const initial = await client.api.snapshot();
    expect(initial).toMatchObject({version: 2, seq: 0, packaged: true, stage: {width: 640, height: 360}, capabilities: {fullscreen: true, orientation: false, close: true}});
    expect(events).toEqual([]);
    await expect(client.api.request({requestId: 'orient', operation: 'app.orientation', payload: {mode: 'portrait'}})).resolves.toMatchObject({status: 'unsupported', code: 'UNSUPPORTED'});
    await expect(client.api.request({requestId: 'full', operation: 'app.fullscreen', payload: {enabled: true}})).resolves.toMatchObject({status: 'success'});
    expect(events.every((event, index) => event.sessionId === initial.sessionId && (index === 0 || event.seq > events[index - 1].seq))).toBe(true);
  } finally {client.dispose(); stop(); host.dispose();}
});

it('relays optional host operations and dialog events through both worker and guest ports',async()=>{
  let notify!: (type:string,value:unknown,extra?:{dialogId?:string})=>void;
  const host=createBridgeSession({stage:{width:480,height:360},visible:true,capabilities:{fullscreen:false,close:false,orientation:false},
    invoke:async()=>({status:'unsupported'}),provider:{snapshot:()=>({capabilities:{account:true,componentUI:true},account:{state:'signed-out'}}),
      subscribe(fn){notify=fn;return ()=>{};},async invoke(call){notify('ui.prepare',{kind:'login'},{dialogId:call.requestId});return {status:'success'};}}});
  const main=createBridgeV2Client(),worker=createBridgeV2Client(),a=new MessageChannel(),b=new MessageChannel();
  const close=serveBridgeV2(a.port1,host),relay=serveBridgeV2(b.port1,{request:main.request,subscribe:main.api.subscribe});
  main.connect(a.port2);worker.connect(b.port2);
  const events:BridgeEvent[]=[];worker.api.subscribe(event=>events.push(event));
  try {
    expect(await worker.api.snapshot()).toMatchObject({account:{state:'signed-out'},capabilities:{account:true}});
    expect(await worker.api.request({requestId:'login',operation:'account.login'})).toMatchObject({status:'success'});
    expect(events[0]).toMatchObject({type:'ui.prepare',dialogId:'login'});
    expect(await worker.api.request({requestId:'update',operation:'update.check'})).toMatchObject({status:'unsupported'});
    expect(await worker.api.request({requestId:'bad',operation:'ui.configure',payload:{dialogId:'x'}})).toMatchObject({code:'INVALID_ARGUMENT'});
  } finally {worker.dispose();relay();main.dispose();close();host.dispose();}
});

it('deduplicates pending/completed commands and rejects conflicting or evicted request IDs', async () => {
  let release!: () => void; const started = vi.fn();
  const {host, invoke} = fixture(vi.fn(async () => {started(); await new Promise<void>(resolve => {release = resolve;}); return {status: 'success'};}));
  const call = {requestId: 'one', operation: 'app.close' as const};
  try {
    const first = host.request(call), second = host.request(call); await vi.waitFor(() => expect(started).toHaveBeenCalledOnce());
    expect(invoke).toHaveBeenCalledOnce();
    expect(await host.request({...call, operation: 'app.fullscreen', payload: {enabled: true}})).toMatchObject({status: 'failed', code: 'REQUEST_ID_CONFLICT'});
    release(); expect(await first).toEqual(await second); expect(await host.request(call)).toEqual(await first); expect(invoke).toHaveBeenCalledOnce();
    for (let i = 0; i < 130; i++) await host.request({requestId: 'snap:' + i, operation: 'bridge.snapshot'});
    expect(await host.request(call)).toMatchObject({status: 'failed', code: 'STALE_REQUEST'}); expect(invoke).toHaveBeenCalledOnce();
  } finally {host.dispose();}
});

it('cancels only one observer of a merged command and aborts when all observers leave', async () => {
  let release!: () => void, operationSignal!: AbortSignal;
  const {host, invoke} = fixture(vi.fn(async (_call: BridgeCall, signal: AbortSignal) => {operationSignal = signal; await new Promise<void>(resolve => {release = resolve;}); return {status: 'success'};}));
  try {
    const firstController = new AbortController(), secondController = new AbortController(), call = {requestId: 'close-1', operation: 'app.close' as const};
    const first = host.request(call, firstController.signal), second = host.request(call, secondController.signal);
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledOnce()); firstController.abort();
    expect(await first).toMatchObject({status: 'cancelled'}); expect(operationSignal.aborted).toBe(false);
    release(); expect(await second).toMatchObject({status: 'success'});
    const controller = new AbortController(), pending = host.request({requestId: 'close-2', operation: 'app.close'}, controller.signal);
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(2)); controller.abort();
    expect(await pending).toMatchObject({status: 'cancelled'}); expect(operationSignal.aborted).toBe(true);
    release();
  } finally {host.dispose();}
});

it('enforces JSON byte limits, strict operation payloads and domain error privacy', async () => {
  const {host} = fixture(vi.fn(async () => {throw new Error('internal-detail');}));
  try {
    expect(() => bridgeJSON({text: '😀'.repeat(20000)})).toThrow('INVALID_ARGUMENT');
    expect(() => bridgeJSON(JSON.parse('{"__proto__":{"secret":true}}'))).toThrow('INVALID_ARGUMENT');
    expect(() => bridgeJSON({number: Infinity})).toThrow('INVALID_ARGUMENT');
    for (const call of [
      {requestId: 'bad', operation: 'app.fullscreen', payload: {enabled: true, url: 'file:///invalid'}},
      {requestId: 'bad', operation: 'bridge.stage', payload: {width: 0, height: 360}},
      {requestId: 'bad', operation: 'app.close', payload: {extra: true}},
    ]) expect(await host.request(call)).toMatchObject({status: 'failed', code: 'INVALID_ARGUMENT'});
    expect(await host.request({requestId: 'failed', operation: 'app.close'})).toEqual({requestId: 'failed', status: 'failed', code: 'OPERATION_FAILED'});
  } finally {host.dispose();}
});

it('deduplicates stage and visibility events', async () => {
  const {host} = fixture(), events: BridgeEvent[] = []; host.subscribe(event => events.push(event));
  try {
    host.visibility(false); host.visibility(false);
    await host.request({requestId: 'size', operation: 'bridge.stage', payload: {width: 800, height: 450}});
    expect(await host.request({requestId: 'size', operation: 'bridge.stage', payload: {height: 450, width: 800}})).toMatchObject({status: 'success'});
    await host.request({requestId: 'size-again', operation: 'bridge.stage', payload: {width: 800, height: 450}});
    expect(events.filter(event => event.type === 'stage.size')).toHaveLength(1);
    expect(events.filter(event => event.type === 'app.visibility')).toHaveLength(1);
  } finally {host.dispose();}
});

it('rejects transport after disposal and cleans pending requests', async () => {
  const client = createBridgeV2Client(); const pending = client.api.snapshot(); client.dispose();
  await expect(pending).rejects.toThrow('DISCONNECTED'); await expect(client.api.snapshot()).rejects.toThrow('DISCONNECTED');
});
