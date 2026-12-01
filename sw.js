// Service worker della app Gatebill: rende la app installabile e apre anche senza rete.
// La pagina si prende sempre dalla rete (così gli aggiornamenti arrivano subito); se la rete manca, l'ultima copia.
const CACHE = "gatebill-app-v2";
const SHELL = ["./", "./index.html", "./manifest.webmanifest", "./icon.svg"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // Supabase e CDN: mai in cache
  e.respondWith(
    // pagina e version.json sempre dal server, mai dalla cache HTTP del telefono
    fetch(req.mode === "navigate" || url.pathname.endsWith("version.json") ? new Request(req, { cache: "no-store" }) : req).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); } return res; })
      .catch(() => caches.match(req).then((hit) => hit || (req.mode === "navigate" ? caches.match("./index.html") : undefined)))
  );
});
