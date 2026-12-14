const cacheName = "facevoice-offline-v6";
const cdn = "https://cdn.jsdelivr.net";
const models = cdn + "/gh/justadudewhohacks/face-api.js@0.22.2/weights/";
const assets = [
  "./", "./style.css", "./app.js?v=8", "./object-model.html?v=7", "./manifest.webmanifest", "./icon.svg",
  cdn + "/npm/face-api.js@0.22.2/dist/face-api.min.js",
  "./models/tf.min.js", "./models/coco-ssd.min.js", "./models/model.json", "./models/group1-shard1of5", "./models/group1-shard2of5", "./models/group1-shard3of5", "./models/group1-shard4of5", "./models/group1-shard5of5",
  ...["tiny_face_detector", "face_landmark_68_tiny", "face_recognition"].map(
    name => models + name + "_model-weights_manifest.json"
  ),
  ...["tiny_face_detector_model-shard1", "face_landmark_68_tiny_model-shard1",
    "face_recognition_model-shard1", "face_recognition_model-shard2"].map(name => models + name)
];
self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll(assets);
    await self.skipWaiting();
  })());
});
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", event => {
  if (event.request.mode === "navigate") {
    event.respondWith(fetch(event.request).catch(() => caches.match(event.request).then(hit => hit || caches.match(new URL("./", self.location.href)))));
    return;
  }
  if (event.request.method !== "GET") return;
  event.respondWith(caches.match(event.request).then(hit => hit || fetch(event.request)));
});

