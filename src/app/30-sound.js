/* =========================================================
   MESSAGE SOUND NOTIFICATIONS (toggleable)
   ========================================================= */

let soundEnabled = localStorage.getItem("chatbox-sound") !== "off";
let audioCtx = null;

function playMessageSound() {
  if (!soundEnabled) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    audioCtx = audioCtx || new Ctx();
    if (audioCtx.state === "suspended") void audioCtx.resume();
    const now = audioCtx.currentTime;
    const gain = audioCtx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.18, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.35);
    gain.connect(audioCtx.destination);

    [660, 880].forEach((freq, i) => {
      const osc = audioCtx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + i * 0.09);
      osc.connect(gain);
      osc.start(now + i * 0.09);
      osc.stop(now + i * 0.09 + 0.2);
    });
  } catch (_) { /* audio not available — silently ignore */ }
}

const soundNavBtn = document.getElementById("soundNavBtn");

function syncSoundButton() {
  if (!soundNavBtn) return;
  soundNavBtn.setAttribute("aria-pressed", String(soundEnabled));
  soundNavBtn.title = soundEnabled ? "Message sounds on" : "Message sounds off";
}

soundNavBtn?.addEventListener("click", () => {
  soundEnabled = !soundEnabled;
  localStorage.setItem("chatbox-sound", soundEnabled ? "on" : "off");
  syncSoundButton();
  if (soundEnabled) playMessageSound();
  showAppToast(soundEnabled ? "Message sounds on" : "Message sounds off", "info");
});
syncSoundButton();
