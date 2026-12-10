/** Script-visible cookies belong to this game only; never expose host/account cookies. */
export function installGameCookies(document:Document,store:Storage,now:()=>number=Date.now) {
  Object.defineProperty(document,'cookie',{configurable:false,
    get(){
      const result:string[]=[];
      for(const key of Object.keys(store)){
        try{const cookie=JSON.parse(store.getItem(key)!);if(typeof cookie.value!=='string'||(cookie.expires!==null&&cookie.expires<=now())){store.removeItem(key);continue;}result.push(key+'='+cookie.value);}catch{store.removeItem(key);}
      }
      return result.join('; ');
    },
    set(input:unknown){
      const [pair,...attributes]=String(input).split(';'),separator=pair.indexOf('=');if(separator<1)return;
      const name=pair.slice(0,separator).trim(),value=pair.slice(separator+1).trim();
      if(!name||/[\s;,\x00-\x1f\x7f]/.test(name)||/[\x00-\x1f\x7f]/.test(value)||pair.length>4096)return;
      let expires:number|null=null,maxAge:number|undefined;
      for(const attribute of attributes){const split=attribute.indexOf('='),key=(split<0?attribute:attribute.slice(0,split)).trim().toLowerCase(),data=attribute.slice(split+1).trim();
        if(key==='httponly')return;
        if(key==='max-age'&&/^-?\d+$/.test(data))maxAge=Number(data);
        if(key==='expires'&&Number.isFinite(Date.parse(data)))expires=Date.parse(data);
      }
      if(maxAge!==undefined)expires=now()+maxAge*1000;
      if(expires!==null&&expires<=now())store.removeItem(name);
      else store.setItem(name,JSON.stringify({value,expires}));
    }
  });
}
