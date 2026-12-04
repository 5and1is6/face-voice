"use strict";

const ui = Object.fromEntries(
  ["video", "placeholder", "profile", "camera", "enrollment", "scan", "status"]
    .map(id => [id, document.getElementById(id)])
);
const report = message => { ui.status.textContent = message; };
const modelPath = "https://cdn.jsdelivr.net/gh/justadudewhohacks/face-api.js@0.22.2/weights";
let stream, loadingCamera, models, context, audioBuffer, playing;
let templates = [], timer, processing;
let mode = "idle", revision = 0;
const profileKey = "face-voice-profile-v1";
let hits = 0, emptySince = null, armed = true;

function render() {
  ui.camera.disabled = Boolean(loadingCamera) || !templates.length;
  ui.camera.textContent = stream ? "关闭摄像头" : "开启摄像头";
  ui.scan.disabled = !stream || !templates.length || !audioBuffer;
  ui.scan.textContent = mode === "scan" ? "暂停识别" : "开始识别";
}

function setMode(next) {
  revision++;
  clearTimeout(timer);
  mode = next;
  hits = 0;
  emptySince = null;
  armed = true;
  render();
  if (mode !== "idle" && !processing) timer = setTimeout(processFrame, 0);
}

function stopCamera() {
  setMode("idle");
  stream?.getTracks().forEach(track => track.stop());
  stream = null;
  ui.video.srcObject = null;
  ui.video.hidden = true;
  ui.placeholder.hidden = false;
  ui.enrollment.textContent = templates.length ? "已配置一人" : "未导入配置";
  render();
}

function loadModels() {
  if (!window.faceapi) throw new Error("识别组件加载失败，请刷新后重试。");
  models ??= Promise.all([
    faceapi.nets.tinyFaceDetector.loadFromUri(modelPath),
    faceapi.nets.faceLandmark68TinyNet.loadFromUri(modelPath),
    faceapi.nets.faceRecognitionNet.loadFromUri(modelPath)
  ]).catch(() => {
    models = null;
    throw new Error("识别模型下载失败，请检查网络后重试。");
  });
  return models;
}

ui.camera.onclick = async () => {
  if (stream) {
    stopCamera();
    report("摄像头已关闭。");
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    report("请用 Safari 打开此 HTTPS 网页后重试。");
    return;
  }
  loadingCamera = true;
  render();
  report("请允许摄像头权限，正在加载识别模型。");
  let candidate;
  try {
    candidate = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" }, width: { ideal: 640 } }, audio: false
    });
    await loadModels();
    if (document.hidden) throw new Error("请保持网页在前台，然后重新开启摄像头。");
    stream = candidate;
    const track = stream.getVideoTracks()[0];
    track.addEventListener("ended", () => {
      if (stream !== candidate) return;
      stopCamera();
      report("摄像头已断开，请重新开启。");
    });
    ui.video.srcObject = stream;
    ui.video.classList.toggle("mirror", track.getSettings().facingMode === "user");
    ui.video.hidden = false;
    ui.placeholder.hidden = true;
    await ui.video.play();
    report("摄像头已开启，点「开始识别」。");
  } catch (error) {
    candidate?.getTracks().forEach(track => track.stop());
    stopCamera();
    report(error.name === "NotAllowedError" ? "请在 Safari 中允许摄像头权限。" : error.message);
  } finally {
    loadingCamera = false;
    render();
  }
};

async function installProfile(raw, persist) {
  report("正在读取单人配置。");
  try {
    const data = JSON.parse(raw.replace(/^\uFEFF/, ""));
    if (data.version !== 1 || typeof data.photo !== "string" || typeof data.audio !== "string") {
      throw new Error("请选择提供的 FaceVoice-profile.json 文件。");
    }

    await loadModels();
    const image = new Image();
    image.src = "data:image/jpeg;base64," + data.photo;
    await image.decode();
    const faces = await faceapi.detectAllFaces(
      image, new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.5 })
    ).withFaceLandmarks(true).withFaceDescriptors();
    if (faces.length !== 1) throw new Error("配置照片需要有且只有一张清晰人脸。");

    const Audio = window.AudioContext || window.webkitAudioContext;
    context ??= new Audio();
    const bytes = Uint8Array.from(atob(data.audio), character => character.charCodeAt(0));
    const decoded = await context.decodeAudioData(bytes.buffer);
    stopCamera();
    if (playing) playing.stop();
    audioBuffer = decoded;
    templates = [faces[0].descriptor];
    ui.enrollment.textContent = "已配置一人";
    if (persist) {
      try { localStorage.setItem(profileKey, raw); }
      catch {
        report("配置已导入。本次可以识别，重新打开后需再导入。");
        return;
      }
    }
    report("配置已就绪，请开启摄像头。");
  } catch (error) {
    report(error.message || "配置读取失败。");
  } finally {
    render();
  }
}

ui.profile.onchange = async () => {
  const file = ui.profile.files[0];
  if (!file) return;
  ui.profile.disabled = true;
  try { await installProfile(await file.text(), true); }
  catch { report("无法读取配置文件，请重新选择。"); }
  finally {
    ui.profile.value = "";
    ui.profile.disabled = false;
  }
};

async function restoreProfile() {
  let saved;
  try { saved = localStorage.getItem(profileKey); } catch { return; }
  if (!saved) return;
  ui.profile.disabled = true;
  try { await installProfile(saved, false); }
  finally { ui.profile.disabled = false; }
}

ui.scan.onclick = async () => {
  if (mode === "scan") {
    setMode("idle");
    report("已暂停识别。");
    return;
  }
  const current = revision;
  try {
    await context.resume();
    if (context.state !== "running") throw new Error();
  } catch {
    report("Safari 未启用音频，请再次点「开始识别」。");
    return;
  }
  if (current !== revision || !stream || !audioBuffer) return;
  setMode("scan");
  report("正在识别。匹配后需等画面无人约一秒才会再次播放。");
};

function playRecording() {
  if (context.state !== "running") {
    setMode("idle");
    report("音频已被系统暂停，请重新点「开始识别」。");
    return;
  }
  if (playing) return;
  const source = context.createBufferSource();
  source.buffer = audioBuffer;
  source.connect(context.destination);
  source.onended = () => {
    source.disconnect();
    if (playing === source) playing = null;
  };
  source.start();
  playing = source;
  report("已匹配，正在播放录音。");
}

async function processFrame() {
  processing = true;
  const current = revision;
  try {
    if (ui.video.readyState < 2) return;
    const faces = await faceapi.detectAllFaces(
      ui.video, new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.5 })
    ).withFaceLandmarks(true).withFaceDescriptors();
    if (current !== revision) return;
    if (!faces.length) {
      emptySince ??= performance.now();
      if (performance.now() - emptySince >= 1000) armed = true;
    } else {
      emptySince = null;
    }
    const match = armed && faces.length === 1 && templates.some(
      template => faceapi.euclideanDistance(template, faces[0].descriptor) < 0.48
    );
    hits = match ? hits + 1 : 0;
    if (hits >= 3) {
      armed = false;
      hits = 0;
      playRecording();
    }
  } catch {
    if (current === revision) {
      setMode("idle");
      ui.enrollment.textContent = templates.length ? "已配置一人" : "未导入配置";
      report("识别中断，请重新开始。");
    }
  } finally {
    processing = false;
    if (mode !== "idle") timer = setTimeout(processFrame, 260);
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden && stream) {
    stopCamera();
    if (playing) playing.stop();
    report("网页离开前台，已关闭摄像头。");
  }
});
window.addEventListener("pagehide", stopCamera);
render();

async function loadPresetFromLink() {
  const token = new URLSearchParams(location.hash.slice(1)).get("preset");
  if (!token) {
    await restoreProfile();
    return;
  }
  ui.profile.disabled = true;
  report("正在载入单人配置。");
  try {
    const secret = Uint8Array.from(atob(token.replace(/-/g, "+").replace(/_/g, "/")),
      char => char.charCodeAt(0));
    const key = await crypto.subtle.importKey("raw", secret, "AES-GCM", false, ["decrypt"]);
    const response = await fetch("./preset.bin", { cache: "no-store" });
    if (!response.ok) throw new Error();
    const data = new Uint8Array(await response.arrayBuffer());
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: data.slice(0, 12) },
      key, data.slice(12));
    await installProfile(new TextDecoder().decode(plain), true);
  } catch {
    report("自动载入失败，请重新打开专用链接。");
  } finally {
    ui.profile.disabled = false;
  }
}
async function prepareOffline() {
  const status = document.getElementById("offline");
  if (!("serviceWorker" in navigator)) return;
  status.textContent = "正在准备离线文件。";
  try {
    const registration = await navigator.serviceWorker.register("./sw.js");
    const worker = registration.installing || registration.waiting || registration.active;
    if (worker && worker.state !== "activated") {
      await new Promise((resolve, reject) => {
        const update = () => {
          if (worker.state === "activated") resolve();
          if (worker.state === "redundant") reject(new Error());
        };
        worker.addEventListener("statechange", update);
        update();
      });
    }
    status.textContent = "离线文件已就绪。";
  } catch {
    status.textContent = "离线文件准备失败，请联网刷新后重试。";
  }
}
loadPresetFromLink();
prepareOffline();
