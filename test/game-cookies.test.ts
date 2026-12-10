import {expect,it} from 'vitest';
import {gameStorage} from '../packages/player/src/web-storage';
import {installGameCookies} from '../packages/player/src/game-cookies';
it('provides game-only cookie reads, writes, expiry and deletion without touching the host document',()=>{
  const store=gameStorage([],()=>{}),doc={} as Document;let clock=1000;
  installGameCookies(doc,store,()=>clock);
  expect(doc.cookie).toBe('');doc.cookie='language=zh-cn; path=/';doc.cookie='temporary=value; max-age=2';
  expect(doc.cookie).toBe('language=zh-cn; temporary=value');clock=3001;expect(doc.cookie).toBe('language=zh-cn');
  doc.cookie='language=; expires=Thu, 01 Jan 1970 00:00:00 GMT';expect(doc.cookie).toBe('');
  doc.cookie='secret=no; HttpOnly';expect(doc.cookie).toBe('');doc.cookie='invalid';expect(doc.cookie).toBe('');
});
