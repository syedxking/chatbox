/* =========================================================
   v19 · MOBILE SHELL — viewport + mobile chrome
   ---------------------------------------------------------
   ChatBox is a single-document app: the login screen, the chat
   list and the conversation all share one <body>. On phones we
   want that document to behave like a *native app window* —
   no page bounce, no rubber-band, no scrollbar — and we want
   the composer glued to the bottom of the *visual* viewport so
   the on-screen keyboard pushes it up like real WhatsApp.

   This module deliberately owns almost no styling: it only
   (a) measures the viewport and (b) flips classes / custom
   properties on <html>. Every layout rule lives in style.css
   under the banner "v19 · RESPONSIVE APP SHELL".

   Contract exposed to CSS
   -----------------------
     <html class="cb-shell">      phone layout active  (<= 767.98px)
     <html class="cb-kb-open">    keyboard is covering the composer
     --cb-vvh                     visual viewport height, px
     --cb-vv-top                  visual viewport offset from layout viewport
     --cb-kb-inset                pixels of layout viewport hidden by the keyboard
   ========================================================= */

const MOBILE_MAX = 767.98; // must match the CSS breakpoint exactly
const KB_MIN_INSET = 80; // px eaten by the viewport before we call it a keyboard
const FOCUS_GRACE_MS = 1200; // an editable element was focused this recently…

const root = document.documentElement;
const vv = window.visualViewport || null;

/* Tallest height we have seen while no keyboard was up. Comparing against it
   (instead of window.innerHeight) makes keyboard detection work on both iOS,
   where innerHeight ignores the keyboard, and Android, where it shrinks. */
let baselineHeight = 0;
let frame = 0;
let lastKeyboardOpen = false;
let lastEditFocus = -Infinity;

/* A viewport can also get shorter because the window was resized, the device
   rotated or the browser chrome grew — none of which are a keyboard. The one
   thing a keyboard always requires is a focused editable element, so that is
   the gate. Without it, rotating the phone would hide the tab bar. */
function editableIsFocused() {
  const active = document.activeElement;
  if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable)) {
    return true;
  }
  return Date.now() - lastEditFocus <= FOCUS_GRACE_MS;
}

document.addEventListener(
  "focusin",
  (event) => {
    const el = event.target;
    if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) {
      lastEditFocus = Date.now();
      scheduleViewportSync();
    }
  },
  true
);

document.addEventListener("focusout", () => window.setTimeout(scheduleViewportSync, 120), true);

const appScreen = document.getElementById("appScreen");
const isAppPage = Boolean(appScreen);

/* ── viewport sync ─────────────────────────────────────── */

function currentHeight() {
  return Math.round(vv ? vv.height : window.innerHeight);
}

function currentTop() {
  return vv ? Math.round(vv.offsetTop) : 0;
}

function applyViewport() {
  frame = 0;

  const width = Math.max(document.documentElement.clientWidth || 0, window.innerWidth || 0);
  const isMobile = width <= MOBILE_MAX;
  const height = currentHeight();
  const top = currentTop();

  baselineHeight = Math.max(baselineHeight, height);
  const kbInset = Math.max(0, baselineHeight - height);
  const keyboardOpen = isMobile && kbInset >= KB_MIN_INSET && editableIsFocused();

  root.style.setProperty("--cb-vvh", height + "px");
  root.style.setProperty("--cb-vv-top", top + "px");
  root.style.setProperty("--cb-kb-inset", kbInset + "px");

  if (root.classList.contains("cb-shell") !== isMobile) {
    root.classList.toggle("cb-shell", isMobile);
  }
  if (keyboardOpen !== lastKeyboardOpen) {
    root.classList.toggle("cb-kb-open", keyboardOpen);
    lastKeyboardOpen = keyboardOpen;
  }

  // When the keyboard shrinks the viewport the newest message would slide
  // under it, so keep the thread pinned to the bottom.
  if (keyboardOpen) pinMessagesToBottom();
}

function scheduleViewportSync() {
  if (frame) return;
  frame = window.requestAnimationFrame(applyViewport);
}

if (vv) {
  vv.addEventListener("resize", scheduleViewportSync);
  vv.addEventListener("scroll", scheduleViewportSync);
}
window.addEventListener("resize", scheduleViewportSync);
window.addEventListener("orientationchange", () => window.setTimeout(scheduleViewportSync, 120));

/* Visual viewport units only update while something animates; a nudge on
   orientation settle keeps iOS from keeping a stale height. */
window.addEventListener("pageshow", scheduleViewportSync);

scheduleViewportSync();

/* ── keep the thread pinned above the keyboard ──────────── */

let pinHandle = 0;

function pinMessagesToBottom() {
  if (pinHandle) window.clearTimeout(pinHandle);
  pinHandle = window.setTimeout(() => {
    pinHandle = 0;
    const messages = document.getElementById("messages");
    if (!messages) return;
    const distanceFromBottom =
      messages.scrollHeight - messages.scrollTop - messages.clientHeight;
    // Only jump when the reader was already at the live edge.
    if (distanceFromBottom < 140) {
      messages.scrollTop = messages.scrollHeight;
    }
  }, 60);
}

if (isAppPage) {
  const messages = document.getElementById("messages");
  if (messages) {
    messages.addEventListener("scroll", pinMessagesToBottom, { passive: true });
  }
  const input = document.getElementById("messageInput");
  if (input) {
    input.addEventListener("focus", pinMessagesToBottom);
    input.addEventListener("blur", () => window.setTimeout(scheduleViewportSync, 250));
  }
}

/* ── mobile header: search + menu ───────────────────────── */

const MOBILE_MENU_ITEMS = [
  { target: "profileNavBtn", label: "My profile", glyph: "👤" },
  { target: "themeNavBtn", label: "Theme", glyph: "🎨" },
  { target: "soundNavBtn", label: "Message sounds", glyph: "🔊" },
  { target: "mobileFastgptNavBtn", label: "FastGPT", glyph: "✨" },
  { target: "adminNavBtn", label: "Admin dashboard", glyph: "🛡️", optional: true },
  { target: "logoutBtn", label: "Log out", glyph: "⇥" },
];

function buildMobileMenu() {
  const existing = document.getElementById("cbMenu");
  if (existing) return existing;

  const menu = document.createElement("div");
  menu.id = "cbMenu";
  menu.className = "cb-menu";
  menu.hidden = true;

  const backdrop = document.createElement("div");
  backdrop.className = "cb-menu-backdrop";
  backdrop.dataset.cbClose = "1";
  menu.appendChild(backdrop);

  const card = document.createElement("div");
  card.className = "cb-menu-card";
  card.setAttribute("role", "menu");
  card.setAttribute("aria-label", "ChatBox menu");

  for (const item of MOBILE_MENU_ITEMS) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cb-menu-item";
    button.dataset.cbTarget = item.target;
    button.setAttribute("role", "menuitem");
    if (item.optional) button.hidden = true;

    const glyph = document.createElement("span");
    glyph.className = "cb-menu-glyph";
    glyph.setAttribute("aria-hidden", "true");
    glyph.textContent = item.glyph;

    const label = document.createElement("span");
    label.className = "cb-menu-label";
    label.textContent = item.label;

    button.append(glyph, label);
    card.appendChild(button);
  }

  const done = document.createElement("button");
  done.type = "button";
  done.className = "cb-menu-done";
  done.dataset.cbClose = "1";
  done.textContent = "Close";
  card.appendChild(done);

  menu.appendChild(card);
  document.body.appendChild(menu);
  return menu;
}

function isVisible(el) {
  return Boolean(el) && !el.classList.contains("hidden") && el.hidden !== true;
}

function syncMobileMenuItems() {
  const menu = document.getElementById("cbMenu");
  if (!menu) return;
  for (const item of MOBILE_MENU_ITEMS) {
    if (!item.optional) continue;
    const button = menu.querySelector(`[data-cb-target="${item.target}"]`);
    const target = document.getElementById(item.target);
    if (button) button.hidden = !isVisible(target);
  }
}

function setMobileMenu(open) {
  const menu = buildMobileMenu();
  if (open) syncMobileMenuItems();
  menu.hidden = !open;
  root.classList.toggle("cb-menu-open", open);
}

function wireMobileChrome() {
  const searchBtn = document.getElementById("mobileSearchBtn");
  if (searchBtn) {
    searchBtn.addEventListener("click", () => {
      const field = document.getElementById("searchUsers");
      if (!field) return;
      const scroller = document.getElementById("userList");
      if (scroller) scroller.scrollTop = 0;
      field.focus({ preventScroll: true });
      if (typeof field.select === "function" && field.value) field.select();
    });
  }

  const menuBtn = document.getElementById("mobileMenuBtn");
  if (menuBtn) {
    menuBtn.addEventListener("click", () => {
      setMobileMenu(document.getElementById("cbMenu")?.hidden !== false);
    });
  }

  document.addEventListener("click", (event) => {
    const closer = event.target instanceof Element ? event.target.closest("[data-cb-close]") : null;
    if (closer) {
      setMobileMenu(false);
      return;
    }
    const trigger = event.target instanceof Element ? event.target.closest("[data-cb-target]") : null;
    if (!trigger) return;
    const target = document.getElementById(trigger.dataset.cbTarget);
    setMobileMenu(false);
    if (target) window.setTimeout(() => target.click(), 0);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !document.getElementById("cbMenu")?.hidden) {
      setMobileMenu(false);
    }
  });
}

/* ── live "N online" caption in the mobile header ───────── */

function wireMobileStatus() {
  const text = document.getElementById("mobileStatusText");
  const counter = document.getElementById("onlineCount");
  if (!text || !counter) return;

  const paint = () => {
    const value = counter.querySelector("b");
    const count = Number.parseInt(value?.textContent || "0", 10) || 0;
    text.textContent = count > 0 ? count + (count === 1 ? " online" : " online") : "Active";
    text.parentElement?.classList.toggle("is-empty", count === 0);
  };

  paint();
  new MutationObserver(paint).observe(counter, {
    childList: true,
    subtree: true,
    characterData: true,
  });
}

if (isAppPage) {
  wireMobileChrome();
  wireMobileStatus();
}

export { setMobileMenu, scheduleViewportSync };