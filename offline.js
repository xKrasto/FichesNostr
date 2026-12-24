const version = "d554e418304bdedc";
const assets = ["/FichesNostr/assets/index-DYQkKyY4.js","/FichesNostr/assets/index-BOki4qt3.css"];
const root = self.registration.scope;
const prefix = "fiches-shell:" + root;
const name = prefix + version;

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const page = await fetch(root, { cache: "reload" });
    const html = await page.clone().text();
    if (!page.ok || !assets.every(path => html.includes('"' + path + '"')))
      throw Error("App shell and assets are from different releases");
    const cache = await caches.open(name);
    await cache.addAll(assets.map(url => new Request(url, { cache: "reload" })));
    await cache.put(root, page);
  })());
});
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith(prefix) && key !== name)
    .map(key => caches.delete(key)))));
});
self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const navigation = request.mode === "navigate" &&
    (url.pathname === new URL(root).pathname || url.pathname === new URL("index.html", root).pathname);
  if (!navigation && !assets.includes(url.pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(name);
    // Hashed assets are immutable and can disappear from the server on deploy.
    if (!navigation) return await cache.match(url.pathname) ?? fetch(request);
    const response = await fetch(request).catch(() => undefined);
    if (response && response.status < 500) return response;
    return await cache.match(root) ?? response ?? Response.error();
  })());
});
