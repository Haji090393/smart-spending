// Keeps the app's own files on the phone, so that it opens without asking the
// server for each of them. scripts/build.mjs fills in the two values below and
// writes the result to public/sw.js. Spending is never kept here: requests to
// the database pass by untouched.
const VERSION = '';
const FILES = [];

self.addEventListener('install', (event) => {
  // Asks the server about each file, so that all of them are of this version.
  const fresh = FILES.map((f) => new Request(f, { cache: 'no-cache' }));
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(fresh)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n !== VERSION).map((n) => caches.delete(n)))),
  );
});

// A new version waits until the app says that nothing is being typed.
self.addEventListener('message', (event) => {
  if (event.data === 'update') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const { pathname, origin } = new URL(event.request.url);
  if (event.request.method !== 'GET' || origin !== self.location.origin || !FILES.includes(pathname)) return;
  event.respondWith(
    caches
      .open(VERSION)
      .then((cache) => cache.match(pathname))
      .then((kept) => kept ?? fetch(event.request)),
  );
});
