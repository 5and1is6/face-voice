const cacheName = "facevoice-offline-v4";
const cdn = "https://cdn.jsdelivr.net";
const models = cdn + "/gh/justadudewhohacks/face-api.js@0.22.2/weights/";
const assets = [
  "./", "./style.css", "./app.js?v=6", "./object-model.html?v=6", "./manifest.webmanifest", "./icon.svg",
  cdn + "/npm/face-api.js@0.22.2/dist/face-api.min.js",
  cdn + "/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js",
  cdn + "/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js",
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
    const model = "https://storage.googleapis.com/tfjs-models/savedmodel/ssdlite_mobilenet_v2/model.json";
    const response = await fetch(model);
    if (!response.ok) throw new Error("Object model unavailable");
    const manifest = await response.clone().json();
    await cache.put(model, response);
    await cache.addAll(manifest.weightsManifest.flatMap(group =>
      group.paths.map(path => new URL(path, model).href)
    ));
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

