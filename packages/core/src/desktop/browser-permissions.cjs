'use strict';
/** Only the trusted main document may use browser clipboard permissions. */
exports.installBrowserPermissions=(window,dialog)=>{
  let readAllowed=false,prompt;
  window.webContents.session.setPermissionRequestHandler((contents,permission,callback,details)=>{
    const trusted=contents===window.webContents&&details?.isMainFrame===true&&details.requestingUrl==='project://local/index.html';
    if(!trusted){callback(false);return;}
    if(permission==='clipboard-sanitized-write'){callback(true);return;}
    if(permission!=='clipboard-read'){callback(false);return;}
    if(readAllowed){callback(true);return;}
    prompt??=Promise.resolve().then(()=>dialog.showMessageBox(window,{type:'question',title:'Clipboard',message:'Allow this application to read text from your clipboard?',buttons:['Allow','Cancel'],defaultId:1,cancelId:1,noLink:true})).then(result=>{readAllowed=result.response===0;return readAllowed;},()=>false).finally(()=>{prompt=undefined;});
    void prompt.then(allowed=>callback(!window.isDestroyed()&&allowed));
  });
};
