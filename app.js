"use strict";

const ui = Object.fromEntries(
  ["video", "placeholder", "profile", "camera", "enrollment", "scan", "listen", "status"]
    .map(id => [id, document.getElementById(id)])
);
const report = message => { ui.status.textContent = message; };
const modelPath = "https://cdn.jsdelivr.net/gh/justadudewhohacks/face-api.js@0.22.2/weights";
let stream, loadingCamera, models, context, audioBuffer, playing;
const speaker = new Audio();
const silence = "data:audio/wav;base64,UklGRkQDAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YSADAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==";
let audioUrls = {};
let templates = [], timer, processing;
let mode = "idle", revision = 0;
const profileKey = "face-voice-profile-v2";
let hits = 0, emptySince = null, candidateLabel = null, announced = null, objectModel, objectLoading;
const labels = {teacher: "指定人", person: "陌生人", thing: "物品"};
function loadObjectModel() {
  const frame = document.createElement("iframe");
  frame.hidden = true;
  frame.title = "物品识别模型";
  frame.src = "./object-model.html?v=9";
  return new Promise((resolve, reject) => {
    const fail = error => { clearTimeout(timeout); frame.remove(); reject(error); };
    const timeout = setTimeout(() => fail(new Error("物品模型加载超时")), 45000);
    frame.onerror = fail;
    frame.onload = async () => {
      try {
        const detector = await frame.contentWindow.createObjectDetector();
        clearTimeout(timeout);
        resolve(detector);
      }
      catch (error) { fail(error); }
    };
    document.body.append(frame);
  });
}

function render() {
  ui.camera.disabled = Boolean(loadingCamera) || !templates.length;
  ui.camera.textContent = stream ? "关闭摄像头" : "开启摄像头";
  ui.listen.disabled = !audioBuffer;
  ui.scan.disabled = Boolean(loadingCamera) || !stream || !templates.length || !audioBuffer;
  ui.scan.textContent = mode === "scan" ? "暂停识别" : "开始识别";
}

function setMode(next) {
  revision++;
  clearTimeout(timer);
  mode = next;
  hits = 0;
  emptySince = null;
  candidateLabel = announced = null;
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
    report("请用 iPhone 的 Safari 或安卓的 Chrome 打开网页。");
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
    if (document.hidden) throw new Error("请保持网页在前台，然后重新开启摄像头。");
    stream = candidate;
    const track = stream.getVideoTracks()[0];
    track.addEventListener("ended", () => {
      if (stream !== candidate) return;
      stopCamera();
      report("摄像头已断开，请重新开启。");
    });
    ui.video.playsInline = true;
    ui.video.muted = true;
    ui.video.srcObject = stream;
    ui.video.classList.toggle("mirror", track.getSettings().facingMode === "user");
    ui.video.hidden = false;
    ui.placeholder.hidden = true;
    await ui.video.play();
    report("摄像头已开启，可以开始人脸识别。物品模型在后台加载。");
    if (!objectModel && !objectLoading) {
      objectLoading = loadObjectModel().then(detector => {
        objectModel = detector;
        if (stream && mode === "idle") report("摄像头已开启，三类识别均可使用。");
      }).catch(() => {
        if (stream && mode === "idle") report("物品模型未能启动，仍可使用人脸识别。");
      }).finally(() => { objectLoading = null; });
    }
  } catch (error) {
    candidate?.getTracks().forEach(track => track.stop());
    stopCamera();
    report(error.name === "NotAllowedError" ? "请在浏览器中允许摄像头权限。" : error.message);
  } finally {
    loadingCamera = false;
    render();
  }
};

async function installProfile(raw, persist) {
  report("正在读取单人配置。");
  try {
    const data = JSON.parse(raw.replace(/^\uFEFF/, ""));
    if (data.version !== 2 || typeof data.photo !== "string" || !Object.keys(labels).every(key => typeof data.audio?.[key] === "string")) {
      throw new Error("请选择提供的 FaceVoice-three-profile.json 文件。");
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
    const decoded = Object.fromEntries(await Promise.all(Object.keys(labels).map(async key => {
      const bytes = Uint8Array.from(atob(data.audio[key]), character => character.charCodeAt(0));
      return [key, await context.decodeAudioData(bytes.buffer)];
    })));
    stopCamera();
    if (playing) playing.stop();
    speaker.pause();
    Object.values(audioUrls).forEach(url => URL.revokeObjectURL(url));
    audioUrls = Object.fromEntries(Object.keys(labels).map(key => {
      const bytes = Uint8Array.from(atob(data.audio[key]), character => character.charCodeAt(0));
      return [key, URL.createObjectURL(new Blob([bytes], {type: "audio/mpeg"}))];
    }));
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
  speaker.src = silence;
  const outputs = await Promise.allSettled([speaker.play(), context.resume()]);
  if (outputs[0].status === "rejected" && context.state !== "running") {
    report("浏览器未启用音频，请先点「试听录音」。");
    return;
  }
  if (current !== revision || !stream || !audioBuffer) return;
  setMode("scan");
  report(objectModel ? "正在识别指定人、陌生人和物品。" : "正在识别人脸。物品模型未能启动。");
};

ui.listen.onclick = async () => {
  setMode("idle");
  if (playing) playing.stop();
  speaker.src = audioUrls.teacher;
  try {
    await speaker.play();
    report("正在试听指定人的录音。若听不到，请在播放时按音量加键并检查蓝牙音频输出。");
  } catch {
    report("试听失败，请确认配置已导入，然后重新点「试听录音」。");
  }
};

function playRecording(label) {
  if (playing || !speaker.paused && !speaker.ended) return false;
  speaker.src = audioUrls[label];
  speaker.play().catch(() => {
    if (mode === "scan" && !playWithAudioContext(label)) {
      announced = null;
      setMode("idle");
      report("自动播放失败。请先点「试听录音」，再点「开始识别」。");
    }
  });
  report("正在播放：" + labels[label]);
  return true;
}

function playWithAudioContext(label) {
  if (context.state !== "running" || playing) return false;
  const source = context.createBufferSource();
  source.buffer = audioBuffer[label];
  source.connect(context.destination);
  source.onended = () => {
    source.disconnect();
    if (playing === source) playing = null;
  };
  source.start();
  playing = source;
  report("正在播放：" + labels[label]);
  return true;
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
    let label;
    if (faces.length) {
      label = faces.some(face => templates.some(template =>
        faceapi.euclideanDistance(template, face.descriptor) < 0.48
      )) ? "teacher" : "person";
    } else {
      const detector = objectModel;
      const objects = detector ? await detector.detect(ui.video, 20, 0.55) : [];
      if (current !== revision) return;
      const hasPerson = objects.some(object => object.class === "person");
      if (objects.length && !hasPerson) label = "thing";
      if (hasPerson) emptySince = null;
      else if (!objects.length) {
        emptySince ??= performance.now();
        if (performance.now() - emptySince >= 1000) announced = null;
      }
    }

    if (label) emptySince = null;
    hits = label && label === candidateLabel ? hits + 1 : 1;
    candidateLabel = label;
    if (label && hits >= 2 && label !== announced && playRecording(label)) {
      announced = label;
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
    speaker.pause();
    report("网页离开前台，已关闭摄像头。");
  }
});
window.addEventListener("pagehide", stopCamera);
render();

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
restoreProfile();
prepareOffline();

