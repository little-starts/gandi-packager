import {expect,it,vi} from 'vitest';
import {createRequire} from 'node:module';
const {installBrowserPermissions}=createRequire(import.meta.url)('../packages/core/src/desktop/browser-permissions.cjs');
it('limits clipboard permission to the trusted main frame and requires native confirmation for reads',async()=>{
  let handler:any;
  const window={isDestroyed:()=>false,webContents:{session:{setPermissionRequestHandler:(fn:any)=>{handler=fn;}}}},dialog={showMessageBox:vi.fn(async()=>({response:0}))};
  installBrowserPermissions(window,dialog);
  const details={isMainFrame:true,requestingUrl:'project://local/index.html'};
  const call=(contents:any,permission:string,input:any)=>new Promise(resolve=>handler(contents,permission,resolve,input));
  expect(await call(window.webContents,'clipboard-read',{...details,isMainFrame:false})).toBe(false);
  expect(await call({},'clipboard-read',details)).toBe(false);expect(dialog.showMessageBox).not.toHaveBeenCalled();
  expect(await call(window.webContents,'media',details)).toBe(false);
  expect(await call(window.webContents,'clipboard-sanitized-write',details)).toBe(true);
  expect(await call(window.webContents,'clipboard-read',details)).toBe(true);expect(await call(window.webContents,'clipboard-read',details)).toBe(true);expect(dialog.showMessageBox).toHaveBeenCalledOnce();
});
it('keeps clipboard reads denied after cancellation or native dialog failure',async()=>{
  let handler:any;
  const window={isDestroyed:()=>false,webContents:{session:{setPermissionRequestHandler:(fn:any)=>{handler=fn;}}}},dialog={showMessageBox:vi.fn().mockResolvedValueOnce({response:1}).mockRejectedValueOnce(new Error('closed'))};
  installBrowserPermissions(window,dialog);
  const call=()=>new Promise(resolve=>handler(window.webContents,'clipboard-read',resolve,{isMainFrame:true,requestingUrl:'project://local/index.html'}));
  expect(await call()).toBe(false);expect(await call()).toBe(false);
});
