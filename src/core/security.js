/* =========================================================
   src/core/security.js — deterrence guard + security log
   ---------------------------------------------------------
   Moved out of the core module (wave 1 of the codebase split).

   1. ANTI-DEVTOOLS GUARD (right-click / view-source / devtools)
      Warns, logs to the admin Security view. NOT real security —
      the server-side rules are; this is a polite deterrence layer.
      EXEMPT: owners only (the system owner account and anyone
      holding the publicProfiles.role === 'owner' seat). Admins,
      moderators and regular users are NOT exempt.

   2. LOGIN RATE LIMITER (client-side brute-force throttle)
      5 failed password logins within 10 minutes lock attempts
      for 5 minutes, keyed per identifier, stored in localStorage
      so a page reload cannot reset the counter. Firebase keeps
      its own server-side limits; this reduces password spam.
   ========================================================= */

import { db, addDoc, collection, serverTimestamp } from "../../js/data.js";
import { ChatBoxAuth } from "../../js/data.js";
import { roleCache, normalizeRole } from "../../js/roles.js";
import { svc } from "./services.js";

/* ── security event log ─────────────────────────────────── */

const SEC_LOG_MAX = 5;
let secLogQueue = Promise.resolve();
let secLogRecent = 0;

function logSecurityEvent(type, detail) {
  const user = svc().getCurrentUser?.() || ChatBoxAuth.user();
  if (!user) return;
  const now = Date.now();
  if (now - secLogRecent < 8000) return; // rate-limit bursts
  secLogRecent = now;
  const payload = {
    type: String(type).slice(0, 60),
    uid: user.uid,
    detail: String(detail || "").slice(0, 400),
    page: location.pathname.split("/").pop() || "index.html",
    createdAt: serverTimestamp(),
    status: "open"
  };
  secLogQueue = secLogQueue
    .then(() => addDoc(collection(db, "securityLogs"), payload))
    .catch(() => { });
}

function showSecurityWarning() {
  let warn = document.getElementById("securityWarningToast");
  if (!warn) {
    warn = document.createElement("div");
    warn.id = "securityWarningToast";
    warn.className = "security-warning-toast";
    warn.setAttribute("role", "alert");
    warn.innerHTML = '<div class="swt-icon">⚠</div><div><strong>Security warning</strong><p>Viewing source or opening developer tools is not allowed on ChatBox. This attempt has been reported to the administrator.</p></div>';
    document.body.appendChild(warn);
  }
  warn.classList.add("show");
  clearTimeout(showSecurityWarning._t);
  showSecurityWarning._t = setTimeout(() => warn.classList.remove("show"), 5000);
}

let secWarnCount = 0;

/** Only OWNERS may open devtools / view-source (moderation & debugging). */
function isDevtoolsExempt() {
  const user = svc().getCurrentUser?.() || ChatBoxAuth.user();
  if (!user) return false;
  return normalizeRole(roleCache.get(user.uid)) === "owner";
}

function handleSecurityViolation(type, detail) {
  if (isDevtoolsExempt()) return; // owners can use devtools
  showSecurityWarning();
  secWarnCount += 1;
  if (secWarnCount <= SEC_LOG_MAX) logSecurityEvent(type, detail);
}

(function installSecurityGuards() {
  document.addEventListener("contextmenu", (event) => {
    // Keep the native menu on text fields so copy/paste still works.
    const t = event.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
    event.preventDefault();
    handleSecurityViolation("right_click", "Right-click / long-press blocked");
  });

  document.addEventListener("keydown", (event) => {
    const key = (event.key || "").toLowerCase();
    const blockedCombo =
      key === "f12"
      || (event.ctrlKey && event.shiftKey && ["i", "j", "c", "k", "e"].includes(key))
      || (event.metaKey && event.altKey && ["i", "j", "c"].includes(key))
      || (event.ctrlKey && ["u", "s"].includes(key) && !event.shiftKey)
      || (event.metaKey && event.altKey && key === "u");
    if (blockedCombo) {
      event.preventDefault();
      event.stopPropagation();
      handleSecurityViolation("devtools_shortcut", `Blocked ${event.ctrlKey || event.metaKey ? "Ctrl/Meta" : ""}${event.shiftKey ? "+Shift" : ""}+${key.toUpperCase()} or F12`);
    }
  });

  let devtoolsOpen = false;
  const threshold = 170;
  const isTouchLike = window.matchMedia("(pointer: coarse)").matches || window.innerWidth < 700;
  setInterval(() => {
    if (isTouchLike) return; // mobile chrome UI creates false size gaps
    if (isDevtoolsExempt()) return; // owners only
    const open = window.outerWidth - window.innerWidth > threshold
      || window.outerHeight - window.innerHeight > threshold;
    if (open && !devtoolsOpen) handleSecurityViolation("devtools_open", "Developer tools window detected (size heuristic)");
    devtoolsOpen = open;
  }, 2500);
})();

/* ── login brute-force throttle ──────────────────────────── */

const GUARD_KEY = "chatbox-login-guard";
const MAX_FAILURES = 5;
const FAILURE_WINDOW_MS = 10 * 60 * 1000; // 10 min sliding window
const LOCKOUT_MS = 5 * 60 * 1000; // 5 min lockout

function readGuard() {
  try {
    const raw = JSON.parse(localStorage.getItem(GUARD_KEY) || "{}");
    return raw && typeof raw === "object" ? raw : {};
  } catch (_) {
    return {};
  }
}

function writeGuard(record) {
  try {
    localStorage.setItem(GUARD_KEY, JSON.stringify(record));
  } catch (_) { /* storage unavailable — throttle silently disabled */ }
}

function guardKey(identifier) {
  return String(identifier || "").trim().toLowerCase().slice(0, 120);
}

/** True while retries are locked after repeated failures. */
export function isLoginLocked(identifier) {
  const record = readGuard()[guardKey(identifier)];
  if (!record || !record.lockedUntil) return false;
  if (Date.now() >= record.lockedUntil) {
    // Lockout expired — start a fresh window.
    const all = readGuard();
    delete all[guardKey(identifier)];
    writeGuard(all);
    return false;
  }
  return true;
}

/** Milliseconds left in the current lockout (0 when unlocked). */
export function loginLockMsLeft(identifier) {
  const record = readGuard()[guardKey(identifier)];
  return record?.lockedUntil ? Math.max(0, record.lockedUntil - Date.now()) : 0;
}

/** Record a failed attempt; locks the identifier once the window overflows. */
export function noteLoginFailure(identifier) {
  const key = guardKey(identifier);
  if (!key) return;
  const all = readGuard();
  const now = Date.now();
  const entry = all[key] && now - (all[key].firstAt || 0) <= FAILURE_WINDOW_MS
    ? { count: (all[key].count || 0) + 1, firstAt: all[key].firstAt }
    : { count: 1, firstAt: now };
  if (entry.count >= MAX_FAILURES) {
    entry.lockedUntil = now + LOCKOUT_MS;
    entry.count = 0; // fresh window after the lockout
    entry.firstAt = now;
  }
  all[key] = entry;
  writeGuard(all);
}

/** Clear the counter after a successful login. */
export function clearLoginFailures(identifier) {
  const key = guardKey(identifier);
  if (!key) return;
  const all = readGuard();
  if (all[key]) {
    delete all[key];
    writeGuard(all);
  }
}
