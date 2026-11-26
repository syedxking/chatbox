/* =========================================================
   ChatBox UX layer (module 3 of 3) — self-contained.
   1) FastGPT: nav-rail item (desktop), bottom-bar item + floating
      button (mobile-only, styled in style.css).
   2) Back-to-top button for long pages.
   3) Press feedback micro-interaction on buttons.
   ========================================================= */

/* ── FastGPT ──────────────────────────────────────────────
   Paste your FastGPT share link below, e.g.
   https://fastgpt.in/g/your-share-id   (ChatGPT-style share page)
----------------------------------------------------------- */
const FASTGPT_URL =
  "https://fastgpt.in/g/CHANGEME";

function uxToast(message) {
  // Cooperates with the app toast (same element, same classes).
  let el = document.getElementById("appToast");
  if (!el) {
    el = document.createElement("div");
    el.id = "appToast";
    el.className = "app-toast";
    document.body.appendChild(el);
  }
  el.className = "app-toast info";
  el.textContent = message;
  requestAnimationFrame(() => el.classList.add("show"));
  clearTimeout(uxToast._t);
  uxToast._t = setTimeout(() => el.classList.remove("show"), 4200);
}

function openFastGPT() {
  if (!FASTGPT_URL || FASTGPT_URL === "https://fastgpt.in/g/CHANGEME") {
    uxToast("FastGPT link not configured yet — set FASTGPT_URL in js/ux.js.");
    return;
  }
  window.open(FASTGPT_URL, "_blank", "noopener");
}

["fastgptNavBtn", "mobileFastgptNavBtn", "fastgptFab"].forEach((id) => {
  document.getElementById(id)?.addEventListener("click", openFastGPT);
});

/* ── Back to top (long pages) ───────────────────────────── */
const backToTop = document.createElement("button");
backToTop.type = "button";
backToTop.id = "backToTop";
backToTop.className = "back-to-top";
backToTop.setAttribute("aria-label", "Back to top");
backToTop.title = "Back to top";
backToTop.textContent = "↑";
backToTop.addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));
document.body.appendChild(backToTop);

let backToTopTick = false;
window.addEventListener(
  "scroll",
  () => {
    if (backToTopTick) return;
    backToTopTick = true;
    requestAnimationFrame(() => {
      backToTop.classList.toggle("show", window.scrollY > 400);
      backToTopTick = false;
    });
  },
  { passive: true }
);

/* ── Press feedback (micro-interaction) ─────────────────── */
const PRESS_SELECTOR = "button, .nav-item, .bn-item, .theme-option, .icon-btn";
document.addEventListener("pointerdown", (e) => {
  const target = e.target.closest(PRESS_SELECTOR);
  if (target) target.classList.add("pressing");
});
["pointerup", "pointercancel", "pointerleave"].forEach((type) => {
  document.addEventListener(type, () => {
    document.querySelectorAll(".pressing").forEach((el) => el.classList.remove("pressing"));
  });
});
