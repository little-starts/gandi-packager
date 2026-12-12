// Trusted main process. Project factories run only inside the opaque renderer frame.
const {app,BrowserWindow,protocol}=require('electron');
const {readFileSync,writeFileSync,mkdirSync}=require('node:fs');
const path=require('node:path');
mkdirSync(path.join(__dirname,'profile'),{recursive:true});
app.setPath('userData',path.join(__dirname,'profile'));
protocol.registerSchemesAsPrivileged([{scheme:'gandi-authoring',privileges:{standard:true,secure:true,supportFetchAPI:true}}]);
app.commandLine.appendSwitch('no-first-run');
app.commandLine.appendSwitch('mute-audio');
app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{
  const window=new BrowserWindow({show:false,width:480,height:360,webPreferences:{
    sandbox:true,nodeIntegration:false,contextIsolation:true,webSecurity:true,
    partition:'authoring-'+process.pid,backgroundThrottling:false,webviewTag:false
  }});
  const session=window.webContents.session;
  session.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
  session.setPermissionCheckHandler(()=>false);
  session.on('will-download',event=>event.preventDefault());
  session.webRequest.onBeforeRequest({urls:['<all_urls>']},(details,callback)=>callback({cancel:! /^(data:|blob:|about:)/.test(details.url)&&!(details.url==='gandi-authoring://compiler/'&&details.resourceType==='mainFrame')}));
  window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  window.webContents.on('will-navigate',event=>event.preventDefault());
  window.webContents.on('will-attach-webview',event=>event.preventDefault());
  window.webContents.on('render-process-gone',()=>app.exit(1));
  const client=readFileSync(path.join(__dirname,'client.js')).toString('base64');
  const html=`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src blob: data:; script-src data: blob: 'unsafe-eval'; worker-src blob:; img-src data: blob:; media-src data: blob:; font-src data: blob:; style-src 'unsafe-inline' data: blob:; frame-src about: data: blob:"><script src="data:text/javascript;base64,${client}"></script>`;
  session.protocol.registerStringProtocol('gandi-authoring',(request,callback)=>callback(request.url==='gandi-authoring://compiler/'?{mimeType:'text/html',data:html}:{error:-10}));
  await window.loadURL('gandi-authoring://compiler/');
  const request=readFileSync(path.join(__dirname,'request.json'),'utf8');
  const result=await window.webContents.executeJavaScript(`(async()=>{
    const request=${request};
    const decode=text=>Uint8Array.from(atob(text),character=>character.charCodeAt(0));
    const encode=bytes=>{let result='';for(let i=0;i<bytes.length;i+=24576)result+=btoa(String.fromCharCode(...bytes.subarray(i,i+24576)));return result;};
    request.bytes=decode(request.bytes);request.tool=decode(request.tool);
    for(const file of request.resources)file.data=decode(file.data);
    try {const result=await GandiAuthoring.compileRequestInFrame(request);return {json:result.json,files:result.files.map(file=>({path:file.path,data:encode(file.data)}))};}
    catch(error){return {error:error instanceof Error?error.message:String(error)};}
  })()`);
  writeFileSync(path.join(__dirname,'result.json'),JSON.stringify(result));
  window.destroy();app.exit(0);
}).catch(error=>{
  writeFileSync(path.join(__dirname,'result.json'),JSON.stringify({error:error instanceof Error?error.message:String(error)}));
  app.exit(0);
});
