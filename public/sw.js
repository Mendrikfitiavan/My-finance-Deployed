// MY FINANCE : cache hors ligne de l'application (les données sont gérées par l'application elle-même)
const CACHE = "myfinance-v3";
const BASE = new URL("./", self.location).pathname;

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(BASE, { cache: "reload" });
      const html = await res.clone().text();
      const urls = new Set(["manifest.webmanifest", "icon-192.png", "icon-512.png", "apple-touch-icon.png"].map((f) => BASE + f));
      for (const m of html.matchAll(/(?:src|href)="(\/[^"]+)"/g)) urls.add(m[1]);
      await cache.put(BASE, res);
      await Promise.all([...urls].map((u) => cache.add(u).catch(() => {})));
    } catch (_) { /* hors ligne pendant l'installation : sera complété ensuite */ }
    self.skipWaiting();
  })());
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.hostname.endsWith("supabase.co")) return; // les données ne sont jamais mises en cache ici

  // Pages : réseau d'abord (mises à jour dès qu'on est connecté), sinon version enregistrée
  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req)
        .then((res) => { const c = res.clone(); caches.open(CACHE).then((ch) => ch.put(BASE, c)); return res; })
        .catch(() => caches.match(BASE))
    );
    return;
  }

  // Fichiers (code, styles, icônes, polices) : cache d'abord, rafraîchi en arrière-plan
  e.respondWith(
    caches.match(req).then((hit) => {
      const net = fetch(req)
        .then((res) => {
          if (res && (res.ok || res.type === "opaque")) { const c = res.clone(); caches.open(CACHE).then((ch) => ch.put(req, c)); }
          return res;
        })
        .catch(() => hit);
      return hit || net;
    })
  );
});
