/*
 * Effort service worker — offline shell only.
 * Bump CACHE_VERSION whenever shell files change so installed phones update.
 * Also shows notifications sent by db/push/index.ts and opens the board from them.
 */
var CACHE_VERSION = "effort-shell-v13";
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

self.addEventListener("push", function (event) {
  var m = {};
  try { m = event.data.json(); } catch (e) { /* show the plain one */ }
  var clock = function (t) { return new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); };
  var body = m.body || "Something new on the board.";
  if (m.til) body += m.from ? "\nFree " + clock(m.from) + " to " + clock(m.til) : "\nFree til " + clock(m.til);
  event.waitUntil(Promise.all([
    self.registration.showNotification(m.title || "Effort", {
      body: body, tag: m.tag || "effort", renotify: !m.silent, silent: !!m.silent,
      icon: "./icons/icon-192.png",
    }),
    self.clients.matchAll({ type: "window" }).then(function (list) { list.forEach(function (c) { c.postMessage("new"); }); }),
  ]));
});
self.addEventListener("notificationclick", function (event) {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: "window" }).then(function (list) {
    return list.length ? list[0].focus() : self.clients.openWindow("./");
  }));
});
