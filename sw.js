/*
 * Effort service worker — offline shell only.
 * Bump CACHE_VERSION whenever shell files change so installed phones update.
 * Checkpoint 2 note: push notifications will be handled here too
 * (self.addEventListener("push", ...)), which is why this file exists now.
 */
var CACHE_VERSION = "effort-shell-v7";
var SHELL = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./config.js",
  "./data.js",
  "./remote.js",
  "./characters.js",
  "./fonts/gabarito-latin-700-normal.woff2",
  "./fonts/figtree-latin-400-normal.woff2",
  "./fonts/figtree-latin-600-normal.woff2",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png",
];

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE_VERSION).then(function (cache) { return cache.addAll(SHELL); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        return key === CACHE_VERSION ? null : caches.delete(key);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

// Newest version first, saved copy when offline. Only this app's own files are
// ever saved: calls to the shared board go straight through.
self.addEventListener("fetch", function (event) {
  var url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return;
  event.respondWith(
    fetch(event.request).then(function (response) {
      if (response.ok) {
        var copy = response.clone();
        caches.open(CACHE_VERSION).then(function (cache) { cache.put(event.request, copy); });
      }
      return response;
    }).catch(function () {
      return caches.match(event.request, { ignoreSearch: true }).then(function (hit) {
        return hit || (event.request.mode === "navigate" ? caches.match("./index.html") : Response.error());
      });
    })
  );
});
