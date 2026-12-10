import {it,expect} from 'vitest';
import {buildWebView2,refreshPreparedGuest,refreshPreparedHost} from '../scripts/build-webview2.mjs';
import {parse} from 'parse5';
it.each(['inline','link'])('updates a prepared host with %s CSS without changing its guest or settings',format=>{
  const config=JSON.stringify({gameDocument:'<html>immutable guest</html>',compiledProgram:{digest:'original'},autoplay:true});
  const html='<html><head>'+(format==='inline'?'<style>old style</style>':'<link rel="stylesheet" href="data:text/css;base64,b2xk">')+'</head><body><script id="block-host-config" type="application/json">'+config+'</script><script src="data:text/javascript;base64,b2xk"></script></body></html>';
  const result=refreshPreparedHost(html,{script:Buffer.from('new player host'),style:Buffer.from('new style')}).toString('utf8');
  expect(result).toContain(config);expect(result).toContain(format==='inline'?'<style>new style</style>':'href="data:text/css;base64,'+Buffer.from('new style').toString('base64')+'"');expect(result).toContain(Buffer.from('new player host').toString('base64'));
  expect(()=>refreshPreparedHost(html.replace('block-host-config','unknown'),{script:'x',style:'y'})).toThrow();
});

it('refreshes only the guest bootstrap attribute and preserves compiled settings byte for byte',()=>{
  const innerConfig='{"compiledProgram":{"digest":"keep this"},"player":{"width":640}}';
  const guest='<html><body><script id="gandi-packager-config" type="application/json">'+innerConfig+'</script><script src="data:text/javascript;base64,b2xk"></script></body></html>';
  const before={gameDocument:guest,autoplay:true,width:640};
  const html='<html><head><style>old</style></head><body><script id="block-host-config" type="application/json">'+JSON.stringify(before).replace(/</g,'\\u003c')+'</script><script src="data:text/javascript;base64,b2xk"></script></body></html>';
  const result=refreshPreparedHost(html,{script:'host',style:'css',bootstrap:'new bootstrap'}).toString('utf8');
  let raw='';const visit=(node:any)=>{if(node.attrs?.some((a:any)=>a.name==='id'&&a.value==='block-host-config'))raw=node.childNodes.map((c:any)=>c.value||'').join('');for(const child of node.childNodes||[])visit(child);};visit(parse(result));
  const after=JSON.parse(raw);expect({...after,gameDocument:guest}).toEqual(before);
  expect(after.gameDocument).toBe(guest.replace('base64,b2xk','base64,'+Buffer.from('new bootstrap').toString('base64')));
  expect(after.gameDocument).toContain(innerConfig);
});

it('refreshes the separately served game document and keeps its guest config',()=>{
  const guest='<html><body><script id="gandi-packager-config" type="application/json">{"keep":true}</script><script src="data:text/javascript;base64,b2xk"></script></body></html>';
  const result=refreshPreparedGuest(guest,'new bootstrap').toString('utf8');
  expect(result).toContain('{"keep":true}');
  expect(result).toContain('base64,'+Buffer.from('new bootstrap').toString('base64'));
  expect(()=>refreshPreparedGuest(guest.replace('data:text/javascript;base64','text/plain'),'x')).toThrow();
});

it('refuses to rewrite an inline guest bootstrap when the host serves a game file',()=>{
  const config={gameFile:'game.html',autoplay:true};
  const html='<html><head><style>old</style></head><body><script id="block-host-config" type="application/json">'+JSON.stringify(config)+'</script><script src="data:text/javascript;base64,b2xk"></script></body></html>';
  expect(()=>refreshPreparedHost(html,{script:'host',style:'css',bootstrap:'guest'})).toThrow();
});

it('requires the bundled WebView2 runtime DLLs',()=>{
  if(process.platform!=='win32')return;
  const applicationId='0123456789abcdef0123456789abcdef';
  expect(()=>buildWebView2({siteDirectory:'.',settings:{},hostFiles:{},output:'out.exe',buildDirectory:'.',applicationId}))
    .toThrow('Missing WebView2 runtime file: Microsoft.Web.WebView2.Core.dll');
});
