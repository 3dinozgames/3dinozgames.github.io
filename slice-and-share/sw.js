/* Slice & Share: gorseller telefonda saklanir. Sayfanin kendisi her acilista sunucudan yenilenir; baglanti yoksa ya da cok yavassa saklanan acilir */
const V='ss-8d744afc95';
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith('ss-')&&x!=V&&x!='ss-sayfa').map(x=>caches.delete(x)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{const r=e.request,u=new URL(r.url),k=new URL('./',self.location).pathname;
  if(r.method!='GET'||u.origin!=self.location.origin||!u.pathname.startsWith(k))return;
  if(u.pathname.startsWith(k+'img/')){e.respondWith(caches.open(V).then(async c=>{const h=await c.match(u.pathname);if(h)return h;const y=await fetch(u.pathname,{cache:'no-cache'});if(y.status==200)c.put(u.pathname,y.clone()).catch(()=>0);return y}));return}
  if(r.mode=='navigate'&&(u.pathname==k||u.pathname==k+'index.html')){e.respondWith((async()=>{const c=await caches.open('ss-sayfa'),ag=fetch(k,{cache:'no-cache'}).then(y=>{if(y.status==200)c.put(k,y.clone()).catch(()=>0);return y}),h=await c.match(k);
    if(!h)return ag;e.waitUntil(ag.catch(()=>0));return Promise.race([ag.catch(()=>h),new Promise(z=>setTimeout(()=>z(h),3500))])})())}});
