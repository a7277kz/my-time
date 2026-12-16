const cacheName='mytime-v1'
self.oninstall=e=>e.waitUntil(caches.open(cacheName).then(c=>c.addAll(['./','index.html','app.js','style.css','manifest.json','icon.svg'])))
self.onfetch=e=>{if(e.request.method==='GET') e.respondWith(fetch(e.request).catch(()=>caches.match(e.request)))}
