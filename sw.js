const CACHE = "chatbox-shell-v64";
// Precache the built shell. HTML + code are still network-first at runtime —
// this list only guarantees an instant offline paint after first visit.
const SHELL = [
  "/",
  "/index.html",
  "/chat.html",
  "/admin.html",
  "/dist/chat.min.css",
  "/dist/admin.min.css",
  "/dist/core.min.js",
  "/dist/ui.min.js",
  "/assets/dragon.svg",
  "/manifest.webmanifest"
];

// Never intercept Firebase / Google / third-party traffic (CSP + auth break otherwise).
function isBypass(url) {
  const h = url.hostname;
  return (
    h.includes("googleapis.com") ||
    h.includes("google.com") ||
    h.includes("gstatic.com") ||
    h.includes("firebaseio.com") ||
    h.includes("firebasedatabase.app") ||
    h.includes("firebaseapp.com") ||
    h.includes("cloudfunctions.net") ||
    h === "apis.google.com" ||
    h === "accounts.google.com"
  );
}

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(SHELL).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

function isApi(url) {
  return url.pathname === "/api" || url.pathname.startsWith("/api/");
}

function cachePut(req, res) {
  if (!res || !res.ok) return;
  /* /api responses are per-user and change with every request: a cached copy
     is both stale data and (for /api/ops) an admin report on disk. */
  try {
    if (isApi(new URL(req.url))) return;
  } catch {
    return;
  }
  const clone = res.clone();
  caches.open(CACHE).then((c) => c.put(req, clone)).catch(() => {});
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }

  // Let browser handle all third-party + non-same-origin requests.
  if (isBypass(url) || url.origin !== self.location.origin) return;

  // API responses are network-only: never cached, never served from cache.
  if (isApi(url)) return;

  // Documents and code must always be revalidated. Serving them cache-first
  // kept the previous build alive after a deploy, so fixes never showed up
  // until the whole service worker cache was cleared by hand.
  const isCode =
    req.mode === "navigate" || /\.(?:html|js|css|json|webmanifest)$/i.test(url.pathname);

  if (isCode) {
    e.respondWith(
      // cache:"no-cache" revalidates with the server (cheap 304) so a
      // just-deployed fix can never be shadowed by the browser's heuristic
      // HTTP cache — the SW alone being network-first was not enough.
      fetch(req, { cache: "no-cache" })
        .then((res) => {
          cachePut(req, res);
          return res;
        })
        .catch(() =>
          caches
            .match(req)
            .then((cached) => cached || caches.match("/index.html"))
        )
    );
    return;
  }

  // Static assets (images, icons) stay cache-first for speed.
  e.respondWith(
    caches.match(req).then(
      (cached) =>
        cached ||
        fetch(req).then((res) => {
          cachePut(req, res);
          return res;
        })
    )
  );
});
