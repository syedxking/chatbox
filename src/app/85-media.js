/* =========================================================
   ATTACHMENTS — voice notes + files/images
   ---------------------------------------------------------
   There is no Storage bucket on this project, so attachments
   travel as data: URLs inside the message document. Firestore
   caps a document at 1 MiB, so the size limit below is the
   real ceiling — voice notes are recorded at a low bitrate to
   stay well under it.
   ========================================================= */

const ATTACH_MAX_BYTES = 700 * 1024;
/* Anything the user picks may be far larger — photos are re-encoded and videos
   are transcoded in the browser before the size check above applies. */
const IMAGE_ACCEPT_MAX_BYTES = 40 * 1024 * 1024;
const VIDEO_ACCEPT_MAX_BYTES = 300 * 1024 * 1024;
const VIDEO_MAX_SECONDS = 20;
const VIDEO_MAX_EDGE = 480;
/* Photos are resized/re-encoded in the browser before the size check, so a
   normal phone camera shot (3-12 MB, 4000px+) still fits in a message. */
const IMAGE_MAX_EDGE = 1600;
const IMAGE_TARGET_BYTES = 560 * 1024;
const attachInput = document.getElementById("attachInput");
const attachBtn = document.getElementById("attachBtn");
const micBtn = document.getElementById("micBtn");
const dropHint = document.getElementById("dropHint");

function humanFileSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + " KB";
  return (n / (1024 * 1024)).toFixed(1) + " MB";
}

function canvasToBlob(canvas, quality) {
  return new Promise((resolve) => {
    if (canvas.toBlob) canvas.toBlob((blob) => resolve(blob || null), "image/jpeg", quality);
    else resolve(null);
  });
}

/* Downscale to IMAGE_MAX_EDGE and step the JPEG quality down until the
   re-encoded photo fits the message budget. Returns null when the browser
   cannot decode the file (e.g. HEIC) or the result is not smaller. */
async function compressImage(file) {
  if (!file || !String(file.type || "").startsWith("image/")) return null;
  if (/gif|svg/i.test(String(file.type))) return null; // animation / vector: leave alone
  if (typeof createImageBitmap !== "function") return null;

  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return null;
  }

  try {
    const scale = Math.min(1, IMAGE_MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    let width = Math.max(1, Math.round(bitmap.width * scale));
    let height = Math.max(1, Math.round(bitmap.height * scale));
    let quality = 0.82;
    let blob = null;

    for (let attempt = 0; attempt < 7; attempt += 1) {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) return null;
      // White matte so transparent PNGs don't turn black in JPEG.
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
      context.imageSmoothingQuality = "high";
      context.drawImage(bitmap, 0, 0, width, height);

      blob = await canvasToBlob(canvas, quality);
      if (!blob) return null;
      if (blob.size <= IMAGE_TARGET_BYTES) break;

      if (quality > 0.52) {
        quality -= 0.1;
      } else {
        width = Math.max(320, Math.round(width * 0.8));
        height = Math.max(320, Math.round(height * 0.8));
        quality = 0.7;
      }
    }

    if (!blob || blob.size >= file.size) return null;
    return { blob, width, height };
  } finally {
    bitmap.close?.();
  }
}

/* Videos can't be stored inline at their original size, so play the clip into
   a small canvas and re-record it: 20 s of 480p VP8/Opus lands around
   400-600 KB, which fits in one message document. */
async function compressVideo(file) {
  if (!file || !String(file.type || "").startsWith("video/")) return null;
  if (typeof MediaRecorder === "undefined" || typeof HTMLCanvasElement.prototype.captureStream !== "function") return null;

  const sourceUrl = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.src = sourceUrl;
  video.playsInline = true;
  video.muted = false;
  video.preload = "metadata";

  try {
    await new Promise((resolve, reject) => {
      video.onloadedmetadata = resolve;
      video.onerror = () => reject(new Error("That video format could not be opened here."));
      setTimeout(() => reject(new Error("That video took too long to load.")), 15000);
    });

    const duration = Math.min(VIDEO_MAX_SECONDS, Number(video.duration) || VIDEO_MAX_SECONDS);
    if (!video.videoWidth || !video.videoHeight) return null;

    const scale = Math.min(1, VIDEO_MAX_EDGE / Math.min(video.videoWidth, video.videoHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(2, Math.round(video.videoWidth * scale / 2) * 2);
    canvas.height = Math.max(2, Math.round(video.videoHeight * scale / 2) * 2);
    const context = canvas.getContext("2d");
    const stream = canvas.captureStream(24);

    let audioContext = null;
    try {
      audioContext = new (window.AudioContext || window.webkitAudioContext)();
      const source = audioContext.createMediaElementSource(video);
      const destination = audioContext.createMediaStreamDestination();
      source.connect(destination);
      destination.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
    } catch {
      audioContext = null; // silent clip is better than no clip
    }

    const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp8,opus")
      ? "video/webm;codecs=vp8,opus"
      : "video/webm";
    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 380000, audioBitsPerSecond: 48000 });
    const chunks = [];
    recorder.ondataavailable = (event) => { if (event.data?.size) chunks.push(event.data); };
    const stopped = new Promise((resolve) => { recorder.onstop = resolve; });
    recorder.start(250);

    const draw = () => {
      if (video.paused || video.ended) return;
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      requestAnimationFrame(draw);
    };

    await video.play();
    draw();
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, duration * 1000 + 250);
      video.onended = () => { clearTimeout(timer); resolve(); };
    });
    recorder.stop();
    await stopped;
    stream.getTracks().forEach((track) => track.stop());
    audioContext?.close();
    return { blob: new Blob(chunks, { type: "video/webm" }), seconds: Math.round(duration) };
  } finally {
    video.pause();
    video.removeAttribute("src");
    URL.revokeObjectURL(sourceUrl);
  }
}

function blobToDataURL(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read that file."));
    reader.readAsDataURL(blob);
  });
}

/* Attachment markup for a rendered bubble. */
function attachmentHTML(data) {
  const url = data && data.fileUrl;
  if (!url) return "";
  const safeUrl = escapeHTML(String(url));
  const mime = String(data.mimeType || "");
  const name = escapeHTML(String(data.fileName || data.text || "Attachment"));
  const isVoice = String(data.type) === "voice" || mime.startsWith("audio/");

  if (isVoice) {
    const secs = Math.max(1, Math.round(Number(data.duration) || 0));
    return `<div class="msg-attachment msg-voice"><audio controls preload="metadata" src="${safeUrl}"></audio><span class="msg-attach-meta">Voice note · ${secs}s</span></div>`;
  }
  if (mime.startsWith("video/") || String(data.type) === "video") {
    const secs = Math.max(1, Math.round(Number(data.duration) || 0));
    return `<div class="msg-attachment msg-video-wrap"><video class="msg-video" controls playsinline preload="metadata" src="${safeUrl}"></video><span class="msg-attach-meta">Video · ${secs}s · ${humanFileSize(data.fileSize)}</span></div>`;
  }
  if (mime.startsWith("image/")) {
    return `<div class="msg-attachment msg-image-wrap"><img class="msg-image" src="${safeUrl}" alt="${name}" loading="lazy" decoding="async"><span class="msg-attach-meta">${name} · ${humanFileSize(data.fileSize)}</span></div>`;
  }
  return `<div class="msg-attachment msg-file"><a href="${safeUrl}" download="${name}" target="_blank" rel="noopener">📎 <span>${name}</span></a><span class="msg-attach-meta">${humanFileSize(data.fileSize)}</span></div>`;
}

async function sendAttachment(file) {
  if (!currentUser) return;
  if (!file) return;
  if (!activeGroupId && !selectedUser) {
    showAppToast("Open a chat first, then send the file.", "error");
    return;
  }

  const isImage = String(file.type || "").startsWith("image/");
  const isVideo = String(file.type || "").startsWith("video/");
  const pending = appendPendingMessage(isImage ? "Preparing photo…" : isVideo ? "Preparing video…" : "Sending " + file.name + "…");

  try {
    let sendBlob = file;
    let sendName = file.name || "Attachment";
    let sendType = String(file.type || "application/octet-stream");
    let resizedNote = "";

    if (isImage && file.size > IMAGE_ACCEPT_MAX_BYTES) {
      pending?.remove();
      showAppToast(`That photo is ${humanFileSize(file.size)} — pick one under ${humanFileSize(IMAGE_ACCEPT_MAX_BYTES)}.`, "error");
      return;
    }

    if (isVideo) {
      if (file.size > VIDEO_ACCEPT_MAX_BYTES) {
        pending?.remove();
        showAppToast(`That video is ${humanFileSize(file.size)} — pick one under ${humanFileSize(VIDEO_ACCEPT_MAX_BYTES)}.`, "error");
        return;
      }
      pending?.querySelector("p")?.replaceChildren(document.createTextNode("Compressing video… keep this tab open"));
      const clip = await compressVideo(file);
      if (!clip || !clip.blob.size) {
        pending?.remove();
        showAppToast("That video could not be read here — try MP4 or WebM.", "error");
        return;
      }
      if (clip.blob.size > ATTACH_MAX_BYTES) {
        pending?.remove();
        showAppToast(`Even trimmed to ${clip.seconds}s that video is ${humanFileSize(clip.blob.size)} — try a shorter clip.`, "error");
        return;
      }
      pending?.querySelector("p")?.replaceChildren(document.createTextNode("Sending video…"));
      const videoUrl = await blobToDataURL(clip.blob);
      await deliverMessage({
        type: "video",
        text: String(file.name || "video.mp4").slice(0, 120),
        fileUrl: videoUrl,
        fileName: String(file.name || "video.mp4").slice(0, 120),
        mimeType: "video/webm",
        fileSize: clip.blob.size,
        duration: clip.seconds,
        status: "sent",
      });
      pending?.remove();
      showAppToast(`Video sent (${clip.seconds}s, ${humanFileSize(clip.blob.size)})`, "success");
      return;
    }

    if (isImage && (file.size > ATTACH_MAX_BYTES || file.size > 300 * 1024)) {
      const compressed = await compressImage(file);
      if (compressed) {
        sendBlob = compressed.blob;
        sendType = "image/jpeg";
        sendName = String(file.name || "photo").replace(/\.[^.]+$/, "") + ".jpg";
        resizedNote = `${compressed.width}×${compressed.height}`;
      }
    }

    if (sendBlob.size > ATTACH_MAX_BYTES) {
      pending?.remove();
      showAppToast(
        isImage
          ? `That photo is ${humanFileSize(file.size)} and could not be compressed here — try a different picture.`
          : `That file is ${humanFileSize(file.size)} — the limit is ${humanFileSize(ATTACH_MAX_BYTES)}.`,
        "error"
      );
      return;
    }

    pending?.querySelector("p")?.replaceChildren(document.createTextNode(isImage ? "Uploading photo…" : "Uploading…"));
    const dataUrl = await blobToDataURL(sendBlob);
    await deliverMessage({
      type: "file",
      text: sendName,
      fileUrl: dataUrl,
      fileName: String(sendName).slice(0, 120),
      mimeType: String(sendType).slice(0, 120),
      fileSize: sendBlob.size,
      status: "sent",
    });
    pending?.remove();
    showAppToast(
      isImage
        ? `Photo sent (${humanFileSize(sendBlob.size)}${resizedNote ? ", " + resizedNote : ""})`
        : "File sent",
      "success"
    );
  } catch (error) {
    pending?.remove();
    console.error(error);
    showAppToast("Could not send that file: " + error.message, "error");
  }
}

/* ── Voice recording ───────────────────────────────────── */

let voiceRecorder = null;
let voiceChunks = [];
let voiceStartedAt = 0;
let voiceTimer = null;

function stopVoiceUi() {
  clearInterval(voiceTimer);
  voiceTimer = null;
  micBtn?.classList.remove("recording");
  if (micBtn) micBtn.title = "Record a voice message";
}

async function toggleVoiceRecording() {
  if (!activeGroupId && !selectedUser) {
    showAppToast("Open a chat first, then record.", "error");
    return;
  }
  if (voiceRecorder) {
    voiceRecorder.stop();
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    showAppToast("Voice recording is not supported in this browser.", "error");
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const preferred = "audio/webm;codecs=opus";
    const mimeType = MediaRecorder.isTypeSupported(preferred) ? preferred : "audio/webm";
    voiceChunks = [];
    voiceRecorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32000 });

    voiceRecorder.ondataavailable = (event) => {
      if (event.data && event.data.size) voiceChunks.push(event.data);
    };

    voiceRecorder.onstop = async () => {
      stream.getTracks().forEach((track) => track.stop());
      stopVoiceUi();
      const seconds = Math.round((Date.now() - voiceStartedAt) / 1000);
      const blob = new Blob(voiceChunks, { type: mimeType });
      voiceRecorder = null;
      voiceChunks = [];

      if (seconds < 1) {
        showAppToast("That recording was too short.", "error");
        return;
      }
      if (blob.size > ATTACH_MAX_BYTES) {
        showAppToast("That voice note is too long — keep it under a minute.", "error");
        return;
      }

      const pending = appendPendingMessage("Sending voice note…");
      try {
        const dataUrl = await blobToDataURL(blob);
        await deliverMessage({
          type: "voice",
          text: "Voice message",
          fileUrl: dataUrl,
          fileName: "voice-note.webm",
          mimeType,
          fileSize: blob.size,
          duration: seconds,
          status: "sent",
        });
        pending?.remove();
      } catch (error) {
        pending?.remove();
        console.error(error);
        showAppToast("Could not send the voice note: " + error.message, "error");
      }
    };

    voiceStartedAt = Date.now();
    voiceRecorder.start();
    micBtn.classList.add("recording");
    micBtn.title = "Stop and send";
    voiceTimer = setInterval(() => {
      const secs = Math.round((Date.now() - voiceStartedAt) / 1000);
      micBtn.title = "Recording " + secs + "s — tap to send";
    }, 500);
  } catch (error) {
    stopVoiceUi();
    showAppToast("Microphone unavailable: " + (error.message || "permission denied"), "error");
  }
}

/* ── Wiring ────────────────────────────────────────────── */

attachBtn?.addEventListener("click", () => attachInput?.click());

attachInput?.addEventListener("change", async () => {
  const files = Array.from(attachInput.files || []);
  attachInput.value = "";
  for (const file of files) await sendAttachment(file);
});

micBtn?.addEventListener("click", toggleVoiceRecording);

/* Drag a file anywhere over the conversation to send it. */
(function wireDropZone() {
  const zone = document.getElementById("chatPanel");
  if (!zone || !dropHint) return;
  let depth = 0;

  const show = () => dropHint.classList.remove("hidden");
  const hide = () => { depth = 0; dropHint.classList.add("hidden"); };

  const inConversation = () => Boolean(activeGroupId || selectedUser);
  zone.addEventListener("dragenter", (event) => {
    if (!inConversation()) return;
    event.preventDefault();
    depth += 1;
    show();
  });
  zone.addEventListener("dragover", (event) => {
    if (!inConversation()) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  });
  zone.addEventListener("dragleave", () => {
    depth -= 1;
    if (depth <= 0) hide();
  });
  zone.addEventListener("drop", async (event) => {
    event.preventDefault();
    hide();
    const files = Array.from(event.dataTransfer?.files || []);
    for (const file of files) await sendAttachment(file);
  });
})();
