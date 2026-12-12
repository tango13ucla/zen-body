const CACHE_NAME = "zen-body-shell-v15";
const IMMUTABLE_CACHE = "zen-immutable-v1";
const SHELL_ASSETS = ["./", "./index.html", "./manifest.json", "./icon-192.png", "./icon-512.png",
  "./icon-monochrome-192.png",
  "./icon-monochrome-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          SHELL_ASSETS.map((url) =>
            fetch(url, { cache: "no-store" })
              .then((res) => (res && res.ok ? cache.put(url, res) : null))
              .catch(() => {})
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith("zen-body-shell-") && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Permanent Cache-First for Google Fonts so Kyoto Zen typography renders in 0ms across app updates
  if (url.origin === "https://fonts.googleapis.com" || url.origin === "https://fonts.gstatic.com") {
    event.respondWith(
      caches.open(IMMUTABLE_CACHE).then((cache) =>
        cache.match(req).then((cached) => {
          if (cached) return cached;
          return fetch(req).then((res) => {
            if (res && (res.status === 200 || res.type === "opaque")) {
              cache.put(req, res.clone()).catch(() => {});
            }
            return res;
          }).catch(() => cached);
        })
      )
    );
    return;
  }

  // Never intercept cross-origin sync traffic (e.g. ntfy.sh)
  if (url.origin !== self.location.origin) return;

  // Network-First with offline fallback for encrypted vault.enc (fresh online, resilient on flights)
  if (url.pathname.endsWith("vault.enc")) {
    event.respondWith(
      fetch(req, { cache: "no-store" }).then((res) => {
        if (res && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put("./vault.enc", copy)).catch(() => {});
        }
        return res;
      }).catch(() => caches.match("./vault.enc"))
    );
    return;
  }

  const isDocNav =
    req.mode === "navigate" ||
    url.pathname.endsWith("/") ||
    url.pathname.endsWith("/index.html");

  // Fast Network-First (2.2s timeout -> offline cache fallback) for HTML doc nav; SWR for static manifest/icons
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const matchKey = isDocNav ? "./index.html" : req;
      const networkFetch = fetch(isDocNav ? "./index.html" : req, { cache: "no-cache" })
        .then((res) => {
          if (res && res.status === 200) {
            cache.put(matchKey, res.clone()).catch(() => {});
            if (isDocNav) cache.put("./", res.clone()).catch(() => {});
            return res;
          }
          return null;
        })
        .catch(() => null);
      const cached = await cache.match(matchKey, { ignoreSearch: isDocNav });
      if (isDocNav) {
        if (!cached) {
          const fresh = await networkFetch;
          if (fresh) return fresh;
          return fetch(req);
        }
        const timer = new Promise((resolve) => setTimeout(() => resolve(null), 2200));
        const winner = await Promise.race([networkFetch, timer]);
        if (winner) return winner;
        event.waitUntil(networkFetch);
        return cached;
      }

      if (cached) {
        event.waitUntil(networkFetch);
        return cached;
      }

      const fresh = await networkFetch;
      if (fresh) return fresh;
      return cache.match("./index.html");
    })
  );
});
