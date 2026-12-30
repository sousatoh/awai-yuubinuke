const C='yuubinuke-v3';
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(['./','index.html','manifest.webmanifest','icon-192.png'])));self.skipWaiting()});
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
// 便りは常に新しいものを取りにいき、つながらないときだけ手元の控えを使う
self.addEventListener('fetch',e=>{if(e.request.method!=='GET'||new URL(e.request.url).hostname.endsWith('.workers.dev'))return;e.respondWith((e.request.mode==='navigate'?fetch(e.request.url,{cache:'no-cache'}):fetch(e.request)).then(r=>{const k=r.clone();caches.open(C).then(c=>c.put(e.request,k));return r}).catch(()=>caches.match(e.request)))});
// お知らせ：合図だけが届くので、文面は便りから組み立てる
self.addEventListener('push',e=>e.waitUntil((async()=>{
  let title='おたよりが届いています',body='あわいの郵便受け',badge=true;
  try{
    const c=await caches.open('shirase'),h=await c.match('hajime');
    if(h){await c.delete('hajime');if(Date.now()-Number(await h.text())<6e5){title='お知らせを受け取れるようになりました';body='次のおたよりが届いたら、お知らせします';badge=false}}
    if(badge){
      const d=new Date(),t=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
      const l=(await(await fetch('letters.json',{cache:'no-store'})).json()).filter(l=>l.date<=t).sort((a,b)=>a.date<b.date?1:-1)[0];
      if(l&&l.when)title=`${l.when}のおたよりが届いています`;
    }
  }catch{}
  if(badge)await self.navigator.setAppBadge?.(1).catch(()=>{});
  await self.registration.showNotification(title,{body,icon:'icon-192.png',tag:'tayori',lang:'ja'});
})()));
self.addEventListener('notificationclick',e=>{e.notification.close();e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(w=>w[0]?w[0].navigate('./').catch(()=>w[0]).then(c=>(c||w[0]).focus()):self.clients.openWindow('./')))});
