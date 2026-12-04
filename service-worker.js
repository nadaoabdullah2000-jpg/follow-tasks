importScripts(
  "https://www.gstatic.com/firebasejs/13.4.0/firebase-app-compat.js",
  "https://www.gstatic.com/firebasejs/13.4.0/firebase-messaging-compat.js",
  "./firebase-config.js"
);

firebase.initializeApp(self.FOLLOW_TASKS_CONFIG.firebase);
try {
  firebase.messaging().onBackgroundMessage(payload => {
    const data = payload.data || {};
    return self.registration.showNotification(data.title || "New task added", {
      body: data.body || "A new task was added to Follow Tasks.",
      icon: "./icon.svg",
      badge: "./icon.svg",
      tag: data.taskId ? `task-${data.taskId}` : "follow-tasks-update"
    });
  });
} catch (error) {
  console.warn("Phone push notifications could not be initialized:", error);
}

const CACHE_NAME = "follow-tasks-shell-v2";
const APP_SHELL = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./domain.js",
  "./firebase-config.js",
  "./manifest.webmanifest",
  "./icon.svg"
];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(
      keys.filter(key => key.startsWith("follow-tasks-shell-") && key !== CACHE_NAME)
        .map(key => caches.delete(key))
    ))
  );
  self.clients.claim();
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(() => caches.match("./index.html")));
    return;
  }

  event.respondWith(fetch(request).then(response => {
    if (response.ok) {
      const copy = response.clone();
      caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
    }
    return response;
  }).catch(() => caches.match(request)));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if (new URL(client.url).origin === self.location.origin) {
        await client.focus();
        return;
      }
    }
    await self.clients.openWindow(new URL("./", self.location.href).href);
  })());
});
