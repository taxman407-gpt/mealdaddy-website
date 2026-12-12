const CACHE = "mealdaddy-shell-release-20261212-19";
const SHELL = ["./meal-entry-deletion.js?v=20261211-1", "./founding-availability.js?v=20261206-1", "./byok-vault.js?v=20261206-byok-1", "./photo-camera.js?v=20261206-menu-2", "./meal-photos.js?v=20261206-photo-portion-4", "./adult-eligibility.html", "./adult-eligibility.js?v=20261206-founding-1", "./optional-diagnostics.js?v=20261204-release-1", "./draft-navigation.js?v=20261204-release-1", "./photo-review.js?v=20261204-release-1", "./meal-drafts.js?v=20261211-1", "./meal-portion.js?v=20261204-release-1", "./", "./index.html", "./auth.html", "./app.html", "./account.html", "./setup.html", "./styles.css?v=20261206-contrast-2", "./account-entry.css?v=20261211-1", "./auth.js?v=20261211-entry-2", "./app.js?v=20261212-restaurant-photo-1", "./account.js?v=20261211-privacy-1", "./setup.js?v=20261211-phone-shortcut-2", "./entry-date.js?v=20260813-4", "./feedback-guidance.js?v=20261004-1", "./adaptive-hydration.js?v=20261004-1", "./health-metrics.js?v=20260929-1", "./favorite-meal.js?v=20261004-1", "./inflammation-impact.js?v=20261204-release-1", "./metric-progress.js?v=20260930-1", "./metric-order.js?v=20261004-3", "./profile-preferences.js?v=20260929-1", "./saved-foods.js?v=20261204-release-1", "./saved-foods-store.js?v=20261204-release-1", "./restaurant-plan.js?v=20261206-menu-1", "./private-image.js?v=20261004-1", "./supabase-client.js?v=20261204-release-1", "./vendor/supabase-js.js?v=20260813-4", "./entry-reliability.js?v=20261204-release-1", "./entry-reliability.css?v=20261016-1", "./account-owner-tools.js?v=20261008-1"];

self.addEventListener("install", (event) => {
  // Reload known public shell assets so an old HTTP cache cannot pin a repair out.
  const requests = SHELL.map((path) => new Request(new URL(path, self.location.href), { cache: "reload" }));
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(requests)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))));
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET" || new URL(event.request.url).origin !== location.origin) return;
  event.respondWith(fetch(event.request).catch(() => caches.match(event.request)));
});

self.addEventListener("message", event => {
  const port = event.ports[0];
  const sender = event.source;
  if (!port || event.data?.type !== "focus-open-mealdaddy" || sender?.type !== "window") return;
  const home = new URL(sender.url);
  if (home.origin !== self.location.origin || !["/", "/index.html"].includes(home.pathname)) return;

  event.waitUntil((async () => {
    let result = "none";
    try {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const app = windows.find(client => {
        const url = new URL(client.url);
        return client.frameType !== "nested" && client.id !== sender.id &&
          url.origin === home.origin && /^\/app\/(?:app|setup|account|adult-eligibility|auth)(?:\.html)?$/.test(url.pathname);
      });
      if (app) result = "already-open";
      if (app && Date.now() < event.data.deadline) {
        await app.focus();
        result = "focused";
      }
    } catch { /* The browser may reserve tab switching for its own controls. */ }
    port.postMessage({ result });
  })());
});
