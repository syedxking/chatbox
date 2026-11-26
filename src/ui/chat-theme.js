/* =========================================================
   src/ui/chat-theme.js — header dots menu + chat themes
   ---------------------------------------------------------
   Self-contained: DOM + localStorage only, no app state.
   The theme paints the conversation canvas (.chat-area); the
   header and composer keep the app panel colour so messages
   stay readable on every wallpaper.

   The menu is re-parented to <body> and positioned fixed, so
   the header's backdrop-filter / overflow can never clip it.
   ========================================================= */

const THEMES = [
  { id: "crimson", name: "Crimson", file: "assets/themes/crimson.jpg" },
  { id: "cursed-bloom", name: "Cursed Bloom", file: "assets/themes/cursed-bloom.jpg" },
  { id: "musashi", name: "Musashi", file: "assets/themes/musashi.jpg" },
  { id: "ghost", name: "Ghost", file: "assets/themes/ghost.jpg" },
  { id: "southpaw", name: "Southpaw", file: "assets/themes/southpaw.jpg" },
  { id: "lightning", name: "Lightning", file: "assets/themes/lightning.jpg" },
  { id: "ultra-instinct", name: "Ultra Instinct", file: "assets/themes/ultra-instinct.jpg" },
  { id: "black-swordsman", name: "Black Swordsman", file: "assets/themes/black-swordsman.jpg" },
  { id: "the-greatest", name: "The Greatest", file: "assets/themes/the-greatest.jpg" },
  { id: "grand-prix", name: "Grand Prix", file: "assets/themes/grand-prix.jpg" },
  { id: "one-punch", name: "One Punch", file: "assets/themes/one-punch.jpg" },
  { id: "forest-spirit", name: "Forest Spirit", file: "assets/themes/forest-spirit.jpg" }
];

/* One backdrop per conversation, saved on this device:
     chatbox:chatThemes = { [chatId]: themeId }   ("" = that chat has none)
     chatbox:chatTheme  = last theme used anywhere, i.e. the default for
                          conversations that have never picked one.
   The second key is the pre-per-conversation global choice, so an existing
   selection keeps working as the default after the upgrade. */
const THEMES_KEY = "chatbox:chatThemes";
const DEFAULT_KEY = "chatbox:chatTheme";
const VALID = new Set(THEMES.map((t) => t.id));

function readThemes() {
  try {
    const parsed = JSON.parse(localStorage.getItem(THEMES_KEY) || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeThemes(map) {
  try { localStorage.setItem(THEMES_KEY, JSON.stringify(map)); }
  catch { /* storage can be blocked — the theme still applies for this session */ }
}

function currentChatId() {
  return document.body.dataset.chatId || "";
}

function defaultTheme() {
  const saved = localStorage.getItem(DEFAULT_KEY) || "";
  return VALID.has(saved) ? saved : "";
}

/** The backdrop a conversation should show: its own, else the last used one. */
function themeForChat(chatId) {
  if (chatId) {
    const map = readThemes();
    if (Object.prototype.hasOwnProperty.call(map, chatId)) {
      const own = map[chatId];
      return VALID.has(own) ? own : "";
    }
  }
  return defaultTheme();
}

function paintChatTheme(theme) {
  const id = VALID.has(theme) ? theme : "";
  if (id) document.body.dataset.chatTheme = id;
  else delete document.body.dataset.chatTheme;
  document.querySelectorAll(".chat-theme-tile").forEach((tile) => {
    const active = tile.dataset.theme === id;
    tile.setAttribute("aria-pressed", String(active));
  });
}

/** Re-apply whatever the currently open conversation should show. */
function refreshChatTheme() {
  paintChatTheme(themeForChat(currentChatId()));
}

export function applyChatTheme(theme) {
  const id = VALID.has(theme) ? theme : "";
  const chatId = currentChatId();
  if (chatId) {
    const map = readThemes();
    // An explicit "" means this conversation opted out of the default.
    map[chatId] = id;
    writeThemes(map);
  }
  if (id) {
    try { localStorage.setItem(DEFAULT_KEY, id); }
    catch { /* ignore */ }
  }
  paintChatTheme(id);
}

refreshChatTheme();

// The core module announces the open conversation (src/app/80-chat.js).
window.addEventListener("chatbox:conversation", () => refreshChatTheme());

/* ── dots menu ────────────────────────────────────────────── */
const moreBtn = document.getElementById("chatMoreBtn");
const moreMenu = document.getElementById("chatMoreMenu");

// Take the menu out of the header: backdrop-filter on ancestors would
// otherwise become its containing block and squash/clip the panel.
if (moreMenu && moreMenu.parentElement !== document.body) document.body.appendChild(moreMenu);

function placeMenu() {
  if (!moreBtn || !moreMenu) return;
  const rect = moreBtn.getBoundingClientRect();
  moreMenu.style.position = "fixed";
  moreMenu.style.right = "auto";
  moreMenu.style.top = `${Math.round(rect.bottom + 8)}px`;
  const width = moreMenu.offsetWidth || 196;
  const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
  moreMenu.style.left = `${Math.round(left)}px`;
}

function setMoreMenu(open) {
  if (!moreMenu) return;
  if (open) {
    moreMenu.classList.remove("hidden");
    placeMenu();
    moreMenu.classList.add("open");
  } else {
    moreMenu.classList.remove("open");
    moreMenu.classList.add("hidden");
  }
  moreBtn?.setAttribute("aria-expanded", String(open));
}

moreBtn?.addEventListener("click", (event) => {
  event.preventDefault();
  event.stopPropagation();
  setMoreMenu(moreMenu?.classList.contains("hidden") ?? false);
});

/* ── theme sheet ──────────────────────────────────────────── */
const sheet = document.getElementById("chatThemeSheet");
const grid = document.getElementById("chatThemeGrid");

function setThemeSheet(open) {
  if (!sheet) return;
  if (open) refreshChatTheme(); // tick the tile this conversation actually uses
  sheet.classList.toggle("open", open);
  sheet.setAttribute("aria-hidden", String(!open));
  if (open) setMoreMenu(false);
}

if (grid && sheet) {
  const fragment = document.createDocumentFragment();
  THEMES.forEach((theme) => {
    const tile = document.createElement("button");
    tile.type = "button";
    tile.className = "chat-theme-tile";
    tile.dataset.theme = theme.id;
    tile.setAttribute("aria-pressed", "false");
    tile.setAttribute("aria-label", `${theme.name} chat theme`);
    const img = document.createElement("img");
    img.src = theme.file;
    img.alt = "";
    img.loading = "lazy";
    img.decoding = "async";
    const label = document.createElement("span");
    label.textContent = theme.name;
    tile.append(img, label);
    tile.addEventListener("click", () => {
      applyChatTheme(theme.id);
      setThemeSheet(false);
      window.showAppToast?.(`Chat theme: ${theme.name}`, "success");
    });
    fragment.appendChild(tile);
  });
  grid.appendChild(fragment);

  document.getElementById("chatThemeReset")?.addEventListener("click", () => {
    applyChatTheme("");
    setThemeSheet(false);
    window.showAppToast?.("Chat theme removed", "success");
  });
}

document.getElementById("closeChatThemeBtn")?.addEventListener("click", () => setThemeSheet(false));
sheet?.addEventListener("click", (event) => {
  if (event.target === sheet) setThemeSheet(false);
});

/* ── menu item routing ─────────────────────────────────────── */
function handleMenuAction(action) {
  if (!action) return;
  setMoreMenu(false);
  if (action === "theme") setThemeSheet(true);
}

moreMenu?.addEventListener("click", (event) => {
  const item = event.target.closest("[data-chat-action]");
  if (!item) return;
  event.preventDefault();
  handleMenuAction(item.dataset.chatAction);
});

document.addEventListener("click", (event) => {
  if (!moreMenu || moreMenu.classList.contains("hidden")) return;
  if (moreMenu.contains(event.target) || moreBtn?.contains(event.target)) return;
  setMoreMenu(false);
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  setMoreMenu(false);
  setThemeSheet(false);
});

window.addEventListener("resize", () => {
  if (moreMenu && !moreMenu.classList.contains("hidden")) placeMenu();
});
document.getElementById("messages")?.addEventListener("scroll", () => {
  if (moreMenu && !moreMenu.classList.contains("hidden")) setMoreMenu(false);
}, { passive: true });
