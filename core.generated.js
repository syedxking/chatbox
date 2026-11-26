/* =========================================================
   ChatBox app core (module 1 of 5)
   ─ js/firebase.js — Firebase bootstrap: config, init, SDK re-exports
   ─ js/utils.js    — pure helpers: time, HTML escaping, error messages
   ─ js/roles.js    — role + profile-photo kit: caches, badges, lookups
   ─ js/ux.js       — UX layer: FastGPT buttons, back-to-top, press feedback
   ─ copy1.js       — this file: auth + chat application logic
   The state-heavy core stays together on purpose; everything reusable
   is already split out and connected through ES module imports.
   ========================================================= */

/* Data primitives come from js/data.js, which dispatches to Firestore or to
   the Supabase facade (js/db-supabase.js) per call. Swapping this one import
   is what moves a module onto the new stack. */
import {
  db,
  collection,
  doc,
  setDoc,
  getDoc,
  getDocs,
  addDoc,
  writeBatch,
  deleteDoc,
  updateDoc,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  serverTimestamp,
  isSupabaseData,
  ChatBoxAuth,
} from "./js/data.js";


import {
  roleCache,
  photoCache,
  safePhotoURL,
  avatarHTML,
  hydrateAvatars,
  lookupPhoto,
  normalizeRole,
  roleBadgeHTML,
  applyRoleBadge,
  lookupRole,
  hydrateRoleBadges
} from "./js/roles.js";

import { provideServices } from "./src/core/services.js";

/* Feature modules (split out of this file — see src/). */
import "./src/ui/theme.js";
import {
  presenceCache,
  presenceDetails,
  TYPING_TTL_MS,
  setTyping,
  watchTyping,
  setMyPresence,
  refreshPresenceListeners,
  stopAllPresenceListeners,
  stopTypingWatcher,
  mutedUids,
  ensureMutedCache,
  watchUnreadCount
} from "./src/social/presence.js";

import {
  firstLetter,
  escapeHTML,
  relativeTime,
  dateSeparatorLabel,
  lastSeenText,
  setStatusElement,
  friendlyError
} from "./js/utils.js";


/* =========================================================
   DOM ELEMENTS
   ========================================================= */

const authScreen = document.getElementById("authScreen");
const appScreen = document.getElementById("appScreen");

const authForm = document.getElementById("authForm");

const nameInput = document.getElementById("nameInput");
const usernameInput = document.getElementById("usernameInput");
const loginIdentifierInput = document.getElementById("loginIdentifierInput");
const emailInput = document.getElementById("emailInput");
const passwordInput = document.getElementById("passwordInput");
const confirmPasswordInput = document.getElementById("confirmPasswordInput");

const authSubmit = document.getElementById("authSubmit");
const toggleAuth = document.getElementById("toggleAuth");
const authMessage = document.getElementById("authMessage");
const googleAuthBtn = document.getElementById("googleAuthBtn");
const forgotPasswordBtn = document.getElementById("forgotPasswordBtn");

const userList = document.getElementById("userList");
const searchUsers = document.getElementById("searchUsers");

const myName = document.getElementById("myName");
const myAvatar = document.getElementById("myAvatar");
const myStatus = document.getElementById("myStatus");

const logoutBtn = document.getElementById("logoutBtn");

const emptyChat = document.getElementById("emptyChat");
const chatPanel = document.getElementById("chatPanel");

const chatName = document.getElementById("chatName");
const chatAvatar = document.getElementById("chatAvatar");
const chatStatus = document.getElementById("chatStatus");

const messagesEl = document.getElementById("messages");

const messageForm = document.getElementById("messageForm");
const messageInput = document.getElementById("messageInput");
const typingIndicator = document.getElementById("typingIndicator");
const emojiBtn = document.getElementById("emojiBtn");
const emojiPicker = document.getElementById("emojiPicker");
const isChatPage = Boolean(appScreen);
const chatNavBtn = document.getElementById("chatNavBtn");
const updatesNavBtn = document.getElementById("updatesNavBtn");
const updatesPanel = document.getElementById("updatesPanel");
const closeUpdatesBtn = document.getElementById("closeUpdatesBtn");
const notificationsPanel = document.getElementById("notificationsPanel");
const notificationsBtn = document.getElementById("notificationsBtn");
const closeNotificationsBtn = document.getElementById("closeNotificationsBtn");
const addFriendBtn = document.getElementById("addFriendBtn");
const addFriendPanel = document.getElementById("addFriendPanel");
const closeAddFriendBtn = document.getElementById("closeAddFriendBtn");
const addFriendSearch = document.getElementById("addFriendSearch");
const addFriendResults = document.getElementById("addFriendResults");
const notificationsList = document.getElementById("notificationsList");
const adminNavBtn = document.getElementById("adminNavBtn");
// AI elements removed: aiNavBtn, aiPanel, closeAiBtn, aiForm, aiInput, aiMessages, floatingAiBtn.
const reportUserBtn = document.getElementById("reportUserBtn");
const chatInfoBtn = document.getElementById("chatInfoBtn");

// Right slide-in user details drawer (block / mute / report)
const userPanel = document.getElementById("userPanel");
const userPanelBackdrop = document.getElementById("userPanelBackdrop");
const userPanelCloseBtn = document.getElementById("userPanelCloseBtn");
const upRoleBadge = document.getElementById("upRoleBadge");
const chatRoleBadge = document.getElementById("chatRoleBadge");
const ppRoleBadge = document.getElementById("ppRoleBadge");
const profilePreviewRole = document.getElementById("profilePreviewRole");
const upAvatar = document.getElementById("upAvatar");
const upName = document.getElementById("upName");
const upUsername = document.getElementById("upUsername");
const upOnlinePill = document.getElementById("upOnlinePill");
const upMemberSince = document.getElementById("upMemberSince");
const upBioSection = document.getElementById("upBioSection");
const upBio = document.getElementById("upBio");
const upMuteRow = document.getElementById("upMuteRow");
const upMuteToggle = document.getElementById("upMuteToggle");
const upBlockBtn = document.getElementById("upBlockBtn");
const upUnfriendBtn = document.getElementById("upUnfriendBtn");
const upReportBtn = document.getElementById("upReportBtn");
const upUnblockHint = document.getElementById("upUnblockHint");

const verificationModal = document.getElementById("verificationModal");

// Public profile preview modal + report modal (static in chat.html)
const publicProfileModal = document.getElementById("publicProfileModal");
const publicProfileBackdrop = document.getElementById("publicProfileBackdrop");
const publicProfileCloseBtn = document.getElementById("publicProfileCloseBtn");
const ppAvatar = document.getElementById("ppAvatar");
const ppName = document.getElementById("ppName");
const ppUsername = document.getElementById("ppUsername");
const ppOnlinePill = document.getElementById("ppOnlinePill");
const ppBio = document.getElementById("ppBio");
const ppBioSection = document.getElementById("ppBioSection");
const ppWebsite = document.getElementById("ppWebsite");
const ppWebsiteSection = document.getElementById("ppWebsiteSection");
const ppMemberSince = document.getElementById("ppMemberSince");
const ppReportBtn = document.getElementById("ppReportBtn");

const reportModal = document.getElementById("reportModal");
const reportBackdrop = document.getElementById("reportBackdrop");
const reportCloseBtn = document.getElementById("reportCloseBtn");
const reportTargetLabel = document.getElementById("reportTargetLabel");
const reportReasonInput = document.getElementById("reportReasonInput");
const reportSubmitBtn = document.getElementById("reportSubmitBtn");
const reportCancelBtn = document.getElementById("reportCancelBtn");

// Own profile page modal
const profilePage = document.getElementById("profilePage");
const profilePageBackdrop = document.getElementById("profilePageBackdrop");
const profilePageCloseBtn = document.getElementById("profilePageCloseBtn");
const profileAvatarLarge = document.getElementById("profileAvatarLarge");
const profilePhotoBtn = document.getElementById("profilePhotoBtn");
const profilePhotoInput = document.getElementById("profilePhotoInput");
const profileRemovePhotoBtn = document.getElementById("profileRemovePhotoBtn");
const profilePreviewName = document.getElementById("profilePreviewName");
const profileMemberSince = document.getElementById("profileMemberSince");
const profileProvider = document.getElementById("profileProvider");
const profileVerified = document.getElementById("profileVerified");
const profilePreviewUsername = document.getElementById("profilePreviewUsername");
const profileEmailInput = document.getElementById("profileEmailInput");
const profileNameInput = document.getElementById("profileNameInput");
const profileUsernameInput = document.getElementById("profileUsernameInput");
const profileUsernameHint = document.getElementById("profileUsernameHint");
const profileSaveBtn = document.getElementById("profileSaveBtn");
const profilePageMessage = document.getElementById("profilePageMessage");
const profileViewPublicBtn = document.getElementById("profileViewPublicBtn");
const profileNavBtnEl = document.getElementById("profileNavBtn");
const verificationEmailAddress = document.getElementById("verificationEmailAddress");
const verificationStatus = document.getElementById("verificationStatus");
const verifyCodeBtn = document.getElementById("verifyCodeBtn");
const resendCodeBtn = document.getElementById("resendCodeBtn");
const verificationSignOutBtn = document.getElementById("verificationSignOutBtn");
const verificationCloseBtn = document.getElementById("verificationCloseBtn");


/* =========================================================
   VARIABLES
   ========================================================= */

let isRegister = false;

/** Google Auth Provider factory — constructed only on the Firebase stack, at
   the click that needs it, so the SDK is never downloaded by the default
   (Clerk + Supabase) stack. */
function makeGoogleProvider() {
  return isSupabaseData() ? null : createGoogleProvider();
}

let currentUser = null;

// Cached own profile for identity labels + username-change lock.
const myProfile = { uid: null, name: "", username: "", usernameChangedAt: null, emailVerified: null, status: "", birthday: "", createdAt: null, createdAtMs: 0 };

let isAdmin = false;

let selectedUser = null;
// Set while a group conversation owns the chat panel; null for 1:1 chats.
let activeGroupId = null;

let usersCache = [];

let unsubscribeUsers = null;
let unsubscribeOwnProfile = null;
let usersFallbackTimer = null;
let unsubscribeFriendships = [];
const friendIds = new Set();

let unsubscribeMessages = null;

const MAX_MESSAGE_LENGTH = 2000;
const SEND_LIMIT = 5;
const SEND_WINDOW_MS = 10000;
let sendTimestamps = [];

let typingTimer = null;
let unsubscribeFriendRequests = null;
let incomingRequests = [];
let userListRenderVersion = 0;

function isConfiguredAdmin(uid) {
  // Panel/nav admission follows the DB role only — the same authority the
  // server enforces. A member promoted to admin/owner gets the nav from the
  // live role watcher; a demoted one loses it on the same event.
  if (!uid || !currentUser) return false;
  const r = normalizeRole(roleCache.get(uid));
  return r === "admin" || r === "owner";
}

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

/* =========================================================
   COPY MESSAGE + ONLINE COUNTER
   ========================================================= */

function copyMessageText(text, button) {
  const done = () => {
    if (!button) return;
    const old = button.textContent;
    button.textContent = "✓";
    setTimeout(() => { button.textContent = old; }, 1200);
  };
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => {});
  } else {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); done(); } catch (_) {}
    ta.remove();
  }
}

function updateOnlineCounter() {
  const el = document.getElementById("onlineCount");
  if (!el) return;
  const online = usersCache.filter(
    (user) => friendIds.has(user.uid) && presenceCache.get(user.uid) === true
  ).length;
  const numberEl = el.querySelector("b");
  if (numberEl) numberEl.textContent = String(online);
  el.classList.toggle("hidden", usersCache.length === 0);
}

document.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-copy-message]");
  if (!btn) return;
  const bubble = btn.closest("[data-message-text]");
  if (bubble) copyMessageText(bubble.dataset.messageText || "", btn);
});

/** Prefer username, then real name, then email prefix. Never stick on blank/"User" if better data exists. */

function updateMessagesNavBadge() {
  const total = usersCache.reduce((sum, u) => sum + (Number(u.unreadCount) || 0), 0);
  const badge = document.querySelector(".nav-chat-badge");
  if (badge) {
    if (total > 0) {
      badge.textContent = total > 99 ? "99+" : String(total);
      badge.classList.remove("hidden");
    } else {
      badge.textContent = "0";
      badge.classList.add("hidden");
    }
  }
  // Live tab title: unread count follows the user into the browser tab.
  document.title = total > 0 ? `(${total > 99 ? "99+" : total}) ChatBox` : "ChatBox";
}

function resolveUserDisplayName(data = {}) {
  const username = String(data.username || "").replace(/^@+/, "").trim();
  const name = String(data.name || data.displayName || "").trim();
  const emailPrefix = data.email ? String(data.email).split("@")[0].trim() : "";

  if (username && username.toLowerCase() !== "user") return username;
  if (name && name.toLowerCase() !== "user") return name;
  if (emailPrefix && emailPrefix.toLowerCase() !== "user") return emailPrefix;
  if (username) return username;
  if (name) return name;
  if (emailPrefix) return emailPrefix;
  return "User";
}





// Trusted-verification check: Google accounts are verified by Google itself.
// Falls back to the Firestore mirror because a cached ID token can be stale
// right after the user clicks the verification link.
function isTrustedVerified(user) {
  if (!user) return false;
  if (user.emailVerified === true) return true;
  const providers = user.providerData || [];
  if (providers.some((p) => String(p?.providerId || "").includes("google"))) return true;
  if (myProfile?.emailVerified === true) return true;
  return false;
}

function updateVerificationBadge() {
  const user = currentUser || ChatBoxAuth.user();
  let badge = document.getElementById("accountVerifyBadge");
  if (!badge) {
    const host = document.querySelector(".sidebar-header .profile") || document.querySelector(".sidebar-header");
    if (!host) return;
    badge = document.createElement("div");
    badge.id = "accountVerifyBadge";
    badge.className = "account-verify-badge";
    host.appendChild(badge);
  }
  if (!user) {
    badge.classList.add("hidden");
    return;
  }
  badge.classList.remove("hidden");
  if (isTrustedVerified(user)) {
    badge.innerHTML = '<span class="verify-pill verified" title="Email verified">✓ Verified</span>';
  } else {
    badge.classList.add("hidden");
  }
  // Lock / unlock composer
  const form = document.getElementById("messageForm");
  const input = document.getElementById("messageInput");
  if (form) {
    form.classList.toggle("verify-locked", !isTrustedVerified(user));
  }
  if (input && !isTrustedVerified(user)) {
    input.placeholder = "Verify email to message friends…";
    input.setAttribute("readonly", "readonly");
  } else if (input) {
    input.placeholder = "Type a message...";
    input.removeAttribute("readonly");
  }
}

window.showAppToast = showAppToast;
function showAppToast(message, type = "info") {
  let toast = document.getElementById("appToast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "appToast";
    toast.className = "app-toast";
    document.body.appendChild(toast);
  }
  toast.className = `app-toast ${type}`;
  toast.textContent = message;
  clearTimeout(showAppToast._timer);
  requestAnimationFrame(() => toast.classList.add("show"));
  showAppToast._timer = setTimeout(() => toast.classList.remove("show"), 4200);
}

let accountRestrictionActive = false;

/** Accept Firestore Timestamps, ISO strings (Supabase), Date objects and ms. */
function restrictionTime(value) {
  if (value == null) return 0;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (typeof value.toDate === "function") return value.toDate().getTime();
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (value instanceof Date) return value.getTime();
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Map the admin fields on users/{uid} (or a Supabase profiles row) to a live
 *  restriction, or null. Both snake_case columns and camelCase Firestore fields
 *  are accepted so one helper serves the Firebase path and the facade. */
function getAccountRestriction(data) {
  if (!data) return null;
  if (data.banned === true || data.blocked === true) {
    return { type: "banned", reason: String(data.banReason ?? data.ban_reason ?? "").trim() };
  }
  if (data.suspended === true) {
    const until = restrictionTime(data.suspendedUntil ?? data.suspended_until);
    // No timer (legacy/indefinite suspension) or a future timer: still locked.
    if (!until || until > Date.now()) {
      return {
        type: "suspended",
        until,
        daysLeft: until ? Math.max(1, Math.ceil((until - Date.now()) / 86400000)) : null,
        reason: String(data.suspensionReason ?? data.suspension_reason ?? "").trim()
      };
    }
  }
  return null;
}

function showAccountRestriction(restriction) {
  accountRestrictionActive = true;
  document.getElementById("accountRestriction")?.remove();
  const screen = document.createElement("div");
  screen.id = "accountRestriction";
  screen.className = "restriction-screen";
  screen.setAttribute("role", "alertdialog");
  screen.setAttribute("aria-modal", "true");

  const card = document.createElement("div");
  card.className = "restriction-card";
  const icon = document.createElement("div");
  icon.className = "restriction-icon";
  icon.textContent = restriction.type === "banned" ? "⛔" : "⏳";
  const heading = document.createElement("h1");
  heading.textContent = restriction.type === "banned" ? "Your account is banned" : "Your account is suspended";
  const body = document.createElement("p");
  if (restriction.type === "banned") {
    body.textContent = "An administrator has permanently banned this account from ChatBox.";
  } else if (restriction.until) {
    const date = new Date(restriction.until).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
    body.textContent = `Your account is suspended for ${restriction.daysLeft} more day${restriction.daysLeft === 1 ? "" : "s"}. It will be restored automatically on ${date}.`;
  } else {
    body.textContent = "Your account is suspended. An administrator will restore it when the review is complete.";
  }
  card.append(icon, heading, body);

  if (restriction.reason) {
    const reason = document.createElement("p");
    reason.className = "restriction-reason";
    reason.textContent = `Reason: ${restriction.reason}`;
    card.appendChild(reason);
  }
  const help = document.createElement("p");
  help.className = "restriction-help";
  help.textContent = "If you believe this is a mistake, contact the owner or an administrator.";
  const signOutBtn = document.createElement("button");
  signOutBtn.type = "button";
  signOutBtn.className = "restriction-signout";
  signOutBtn.textContent = "Sign out";
  signOutBtn.addEventListener("click", async () => {
    signOutBtn.disabled = true;
    // The new stack has no Firebase session; use the Clerk one.
    if (isSupabaseData() && window.ChatBoxAuth) {
      try { await window.ChatBoxAuth.signOut(); } catch (_) {}
      location.replace("index.html");
      return;
    }
    await signOut(auth);
  });
  card.append(help, signOutBtn);
  screen.appendChild(card);
  document.body.appendChild(screen);
}

let lastRestrictionKey = "";

function clearAccountRestriction() {
  accountRestrictionActive = false;
  lastRestrictionKey = "";
  document.getElementById("accountRestriction")?.remove();
}

/* Repaint only when the restriction actually changed, so the 15s guard does
   not tear down the lock screen (and its Sign out focus) every tick. */
function applyAccountRestriction(restriction) {
  if (!restriction) return false;
  const key = JSON.stringify(restriction);
  if (!accountRestrictionActive || key !== lastRestrictionKey) {
    lastRestrictionKey = key;
    showAccountRestriction(restriction);
  }
  return true;
}

/* Admin warnings: newest unread warning opens as a blocking popup. */
let unsubscribeWarnings = null;
let warningPopupOpen = false;

function startWarningsListener(user) {
  unsubscribeWarnings?.();
  if (!user) return;
  unsubscribeWarnings = onSnapshot(
    query(collection(db, "users", user.uid, "warnings"), orderBy("issuedAt", "desc"), limit(5)),
    (snap) => {
      if (warningPopupOpen) return;
      const next = snap.docs.find((d) => d.data()?.status === "unread");
      if (next) showWarningPopup(next.id, next.data() || {}, user.uid);
    },
    (error) => console.warn("Warnings listener:", error?.message || error)
  );
}

function showWarningPopup(warningId, data, uid) {
  if (warningPopupOpen) return;
  warningPopupOpen = true;
  document.getElementById("warningPopup")?.remove();
  const overlay = document.createElement("div");
  overlay.id = "warningPopup";
  overlay.className = "warning-overlay";
  const card = document.createElement("div");
  card.className = "warning-card";
  const heading = document.createElement("h2");
  heading.textContent = "⚠️ Warning from the admin";
  const message = document.createElement("p");
  message.className = "warning-message";
  message.textContent = String(data.message || "Please review the community rules.");
  const meta = document.createElement("p");
  meta.className = "warning-meta";
  meta.textContent = data.issuedAt?.toDate
    ? `Issued ${data.issuedAt.toDate().toLocaleString()}`
    : "Issued by an administrator";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "warning-ack";
  button.textContent = "I understand";
  button.addEventListener("click", async () => {
    button.disabled = true;
    button.textContent = "Closing…";
    try {
      await updateDoc(doc(db, "users", uid, "warnings", warningId), {
        status: "read",
        readAt: serverTimestamp()
      });
    } catch (error) {
      console.warn("Could not mark warning read:", error?.message || error);
    }
    overlay.remove();
    warningPopupOpen = false;
    // Re-subscribe so a second unread warning opens immediately instead of
    // waiting for the next page load.
    startWarningsListener(currentUser || ChatBoxAuth.user());
  });
  card.append(heading, message, meta, button);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
}

let supabaseProfileGuardTimer = null;
let supabaseGuardCheck = null;
let supabaseGuardWatching = false;

/* The facade polls Firestore-shaped documents every 2.5s, but the admin flags
   are the one thing that must be fast after a moderator acts. This reads the
   live profiles row directly (RLS allows the owner of the row) and locks the
   UI the moment banned/blocked/suspended changes. */
function startSupabaseProfileGuard(uid) {
  const id = uid || (currentUser && currentUser.uid);
  if (!id || !window.ChatBoxAuth) return;

  clearInterval(supabaseProfileGuardTimer);

  const check = async () => {
    try {
      const sb = await window.ChatBoxAuth.supabase();
      const { data, error } = await sb
        .from("profiles")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      if (error || !data) return;
      const restriction = getAccountRestriction(data);
      if (applyAccountRestriction(restriction)) return;
      if (accountRestrictionActive) {
        // Lifted while the lock screen was open: reboot so listeners and the
        // composer start from a clean state.
        location.reload();
      }
    } catch (error) {
      console.warn("Profile restriction check failed:", error?.message || error);
    }
  };

  supabaseGuardCheck = check;
  void check();
  supabaseProfileGuardTimer = setInterval(check, 15000);

  if (!supabaseGuardWatching) {
    supabaseGuardWatching = true;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") void supabaseGuardCheck?.();
    });
  }
}

function startOwnProfileGuard() {
  unsubscribeOwnProfile?.();
  unsubscribeOwnProfile = null;
  // On the new stack the profile lives in Supabase; a Firestore snapshot would
  // be the retired backend.
  if (isSupabaseData()) {
    startSupabaseProfileGuard(currentUser?.uid);
    return;
  }
  if (!currentUser) return;
  unsubscribeOwnProfile = onSnapshot(doc(db, "users", currentUser.uid), async (snap) => {
    const data = snap.data() || {};
    const restriction = getAccountRestriction(data);
    if (restriction) {
      showAccountRestriction(restriction);
      return;
    }
    if (accountRestrictionActive) {
      // Admin lifted the restriction while the lock screen was open: reboot
      // the app so listeners/composer start from a clean state.
      location.reload();
      return;
    }
    // Keep the verified state hot (badge + composer gate react instantly,
    // without waiting for the next auth-token refresh).
    if (typeof data.emailVerified !== "undefined") myProfile.emailVerified = data.emailVerified;
    if (data.emailVerified === true) updateVerificationBadge();
  }, (error) => console.error("Own profile guard error:", error));
}



function isAnnouncementForUser(d, user){
  if(!d || (d.target||"all")==="all") return true;
  if(d.target==="new7"){
    const created = myProfile?.createdAt?.toDate ? myProfile.createdAt.toDate().getTime() : (typeof myProfile?.createdAtMs==="number"?myProfile.createdAtMs:0);
    if(!created) return true; // fail open
    return (Date.now() - created) <= 7*24*60*60*1000;
  }
  return true;
}
async function checkUnseenAnnouncementPopup(user) {
  if (!user || !isChatPage) return;
  // "Normal user login" — show the once-per-update popup to non-admin/non-owner users.
  const role = typeof normalizeRole === "function" ? normalizeRole(roleCache.get(user.uid)) : "";
  if (isAdmin || role === "owner") return;
  try {
    const snap = await getDocs(query(collection(db, "announcements"), orderBy("createdAt", "desc"), limit(5)));
    const now = Date.now();
    const latest = snap.docs.map(d => ({ id: d.id, ...(d.data() || {}) })).find(d => {
      if (d.status === "scheduled" && d.publishAt?.toDate) { if (d.publishAt.toDate().getTime() > now) return false; }
      else if (d.status === "scheduled") return false;
      return isAnnouncementForUser(d, user);
    });
    if (!latest) return;
    const seenKey = "chatbox:lastSeenAnnouncement:" + user.uid;
    if (localStorage.getItem(seenKey) === latest.id) return;
    showUpdatePopup(latest, seenKey);
  } catch (e) {
    console.warn("Update popup check skipped:", e?.message || e);
  }
}


function maybeShowWelcomePopup(user) {
  try {
    if (!user?.uid) return false;
    const setupCard = document.getElementById("usernameSetupModal");
    if (setupCard && !setupCard.classList.contains("hidden")) return false;
    const key = "chatbox:welcomeSeen:" + user.uid;
    if (localStorage.getItem(key)) return false;
    const created = Date.parse(user.metadata?.creationTime || "") || 0;
    const isNew = created ? (Date.now() - created) < 14 * 24 * 60 * 60 * 1000 : false;
    if (!isNew) { localStorage.setItem(key, "1"); return false; }
    const overlay = document.createElement("div");
    overlay.className = "update-popup-overlay show";
    overlay.innerHTML = `
      <div class="update-popup-card" role="dialog" aria-modal="true" aria-label="Welcome to ChatBox">
        <div class="update-popup-badge">Welcome</div>
        <h3>Welcome to ChatBox! 🎉</h3>
        <p class="update-popup-body">We’re glad you’re here. Set up your profile, add friends by username, and start chatting in a clean, private space. Check <b>Updates</b> anytime for new features and announcements.</p>
        <div class="update-popup-meta">You’re all set — have a great time connecting.</div>
        <div class="update-popup-actions">
          <button type="button" class="update-popup-btn primary" id="welcomePopupClose">Let’s go</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const close = () => { try { localStorage.setItem(key, "1"); } catch {} overlay.remove(); };
    overlay.querySelector("#welcomePopupClose")?.addEventListener("click", close);
    overlay.addEventListener("click", (e) => { if (e.target === overlay) close(); });
    return true;
  } catch { return false; }
}

function showUpdatePopup(item, seenKey) {
  let overlay = document.getElementById("updatePopupOverlay");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "updatePopupOverlay";
    overlay.className = "update-popup-overlay";
    document.body.appendChild(overlay);
  }
  const title = escapeHTML(item.title || "New update");
  const body = escapeHTML(item.body || "");
  const by = escapeHTML(item.createdByName || (item.createdByEmail ? String(item.createdByEmail).split("@")[0] : "") || "Admin");
  overlay.innerHTML = `
    <div class="update-popup-card" role="dialog" aria-label="New update">
      <div class="update-popup-badge">✦ New update</div>
      <h3>${title}</h3>
      <p class="update-popup-body">${body}</p>
      <small class="update-popup-meta">by ${by}</small>
      <div class="update-popup-actions">
        <button type="button" class="update-popup-btn ghost" id="updatePopupClose">Got it</button>
        <button type="button" class="update-popup-btn primary" id="updatePopupView">View updates</button>
      </div>
    </div>`;
  overlay.classList.add("show");
  const markSeen = () => { try { localStorage.setItem(seenKey, item.id); } catch(_){} };
  document.getElementById("updatePopupClose")?.addEventListener("click", () => { markSeen(); overlay.classList.remove("show"); overlay.remove(); });
  document.getElementById("updatePopupView")?.addEventListener("click", () => {
    markSeen(); overlay.classList.remove("show"); overlay.remove();
    loadAdminUpdates?.();
    updatesPanel?.classList.remove("hidden");
    updatesNavBtn?.classList.add("active");
    chatNavBtn?.classList.remove("active");
  });
  overlay.addEventListener("click", (e) => { if (e.target === overlay) { markSeen(); overlay.classList.remove("show"); overlay.remove(); } });
}

async function loadAdminUpdates() {
  if (!updatesPanel) return;
  const empty = updatesPanel.querySelector(".updates-empty");
  if (!empty) return;
  try {
    const snap = await getDocs(query(collection(db, "announcements"), orderBy("createdAt", "desc"), limit(20)));
    if (snap.empty) {
      empty.innerHTML = '<div class="updates-symbol">✦</div><strong>No announcements yet</strong><p>Admin updates will appear here.</p>';
      return;
    }
    empty.classList.add("announcement-list");
    const now = Date.now();
    const visible = snap.docs.filter((item) => {
      const d = item.data() || {};
      if (d.status === "scheduled" && d.publishAt?.toDate) {
        if (d.publishAt.toDate().getTime() > now) return false;
      } else if (d.status === "scheduled") return false;
      return isAnnouncementForUser(d, currentUser);
    });
    if (!visible.length) {
      empty.innerHTML = '<div class="updates-symbol">✦</div><strong>No announcements yet</strong><p>Admin updates will appear here.</p>';
      return;
    }
    empty.innerHTML = visible.map(item => {
      const d = item.data() || {};
      const when = d.createdAt?.toDate ? d.createdAt.toDate().toLocaleString() : "Just now";
      const by = d.createdByName || (d.createdByEmail ? String(d.createdByEmail).split("@")[0] : "") || "Admin";
      return `<article class="announcement-card">
        <div class="announcement-icon">✦</div>
        <div><strong>${escapeHTML(d.title || "Announcement")}</strong>
        <p>${escapeHTML(d.body || "")}</p><small>${escapeHTML(when)} · by ${escapeHTML(by)}</small></div>
      </article>`;
    }).join("");
  } catch (error) {
    console.error("Announcements error:", error);
    empty.innerHTML = `<div class="updates-symbol">!</div><strong>Updates unavailable</strong><p>${escapeHTML(error.message)}</p>`;
  }
}

adminNavBtn?.addEventListener("click", () => {
  if (isAdmin) window.location.href = "admin.html";
});

updatesNavBtn?.addEventListener("click", () => {
  loadAdminUpdates();
  
  const isOpen = updatesPanel && !updatesPanel.classList.contains("hidden");
  updatesPanel?.classList.toggle("hidden", isOpen);
  updatesNavBtn.classList.toggle("active", !isOpen);
  chatNavBtn?.classList.toggle("active", isOpen);
  notificationsPanel?.classList.add("hidden");
  notificationsBtn?.classList.remove("active");
  addFriendPanel?.classList.add("hidden");
  addFriendBtn?.classList.remove("active");
});

closeUpdatesBtn?.addEventListener("click", () => {
  updatesPanel?.classList.add("hidden");
  updatesNavBtn?.classList.remove("active");
  chatNavBtn?.classList.add("active");
});

function toggleNotifications(isOpen) {
  if (!notificationsPanel) return;

  if (isOpen) {
    updatesPanel?.classList.add("hidden");
    updatesNavBtn?.classList.remove("active");
    chatNavBtn?.classList.remove("active");
    addFriendPanel?.classList.add("hidden");
    addFriendBtn?.classList.remove("active");
  } else {
    chatNavBtn?.classList.add("active");
  }

  notificationsPanel.classList.toggle("hidden", !isOpen);
  notificationsBtn?.classList.toggle("active", isOpen);
}

function toggleAddFriend(isOpen) {
  if (!addFriendPanel) return;
  if (isOpen) {
    updatesPanel?.classList.add("hidden");
    updatesNavBtn?.classList.remove("active");
    notificationsPanel?.classList.add("hidden");
    notificationsBtn?.classList.remove("active");
    chatNavBtn?.classList.remove("active");
  } else {
    chatNavBtn?.classList.add("active");
  }
  addFriendPanel.classList.toggle("hidden", !isOpen);
  addFriendBtn?.classList.toggle("active", isOpen);
  if (isOpen) {
    renderAddFriendResults();
    addFriendSearch?.focus();
  }
}

function friendshipId(uid1, uid2) {
  return [uid1, uid2].sort().join("_");
}

function friendRequestId(uid1, uid2) {
  return `${friendshipId(uid1, uid2)}_request`;
}

function renderFriendNotifications() {
  if (!notificationsList) return;
  if (!incomingRequests.length) {
    notificationsList.innerHTML = "<strong>No new notifications</strong><p>New friend activity and messages will appear here.</p>";
    return;
  }
  notificationsList.innerHTML = incomingRequests.map((request) => `
    <article class="friend-request" data-request-id="${escapeHTML(request.id)}">
      <strong>${escapeHTML(request.senderName || "Someone")}</strong>
      <p>sent you a friend request.</p>
      <div class="friend-request-actions">
        <button type="button" data-request-action="accept">Accept</button>
        <button type="button" data-request-action="reject">Reject</button>
      </div>
    </article>
  `).join("");
}

function startFriendRequestListener() {
  unsubscribeFriendRequests?.();
  if (!currentUser) return;
  const requestsQuery = query(collection(db, "notifications", currentUser.uid, "items"));
  unsubscribeFriendRequests = onSnapshot(requestsQuery, (snapshot) => {
    incomingRequests = snapshot.docs
      .map((item) => ({ id: item.id, ...item.data() }))
      .filter((request) => request.type === "friend_request" && request.status === "pending");
    renderFriendNotifications();
  }, (error) => console.error("Friend requests error:", error));
  void reconcileIncomingRequests();
}

async function reconcileIncomingRequests() {
  if (!currentUser || !usersCache.length) return;

  const legacyRequests = await Promise.all(usersCache.map(async (user) => {
    try {
      const request = await getFriendRequestBetween(user.uid, currentUser.uid);
      if (!request || request.status !== "pending" || request.receiverId !== currentUser.uid) return null;

      // Only create the notification if it doesn't already exist.
      // Avoids triggering the update rule which blocks non-receivers.
      const notifRef = doc(db, "notifications", currentUser.uid, "items", request.id);
      const notifSnap = await getDoc(notifRef);
      if (!notifSnap.exists()) {
        await setDoc(notifRef, {
          type: "friend_request",
          requestId: request.id,
          senderId: request.senderId,
          senderName: request.senderName || user.name || "Someone",
          receiverId: currentUser.uid,
          status: "pending",
          createdAt: request.createdAt || serverTimestamp()
        });
      }

      return {
        id: request.id,
        type: "friend_request",
        requestId: request.id,
        senderId: request.senderId,
        senderName: request.senderName || user.name || "Someone",
        receiverId: currentUser.uid,
        status: "pending",
        createdAt: request.createdAt
      };
    } catch (error) {
      console.warn("Could not reconcile friend request:", error.message);
      return null;
    }
  }));

  const merged = new Map(incomingRequests.map((request) => [request.id, request]));
  legacyRequests.filter(Boolean).forEach((request) => merged.set(request.id, request));
  incomingRequests = [...merged.values()];
  renderFriendNotifications();
}

async function getFriendRequestBetween(uid1, uid2) {
  const request = await getDoc(doc(db, "friendRequests", friendRequestId(uid1, uid2)));
  return request.exists() ? { id: request.id, ...request.data() } : null;
}

async function areFriends(uid1, uid2) {
  return (await getDoc(doc(db, "friendships", friendshipId(uid1, uid2)))).exists();
}



async function sendFriendRequestTo(user) {
  if (!currentUser || !user) return;
  if (await areFriends(currentUser.uid, user.uid)) throw new Error("You are already friends.");
  const existing = await getFriendRequestBetween(currentUser.uid, user.uid);
  if (existing?.status === "pending") {
    if (existing.senderId === currentUser.uid) {
      // Request already sent — notification doc already exists in receiver's
      // subcollection from the original batch.commit(). Nothing to do here.
      renderAddFriendResults();
      return;
    }
    throw new Error("This user already sent you a friend request.");
  }
  if (existing?.status === "accepted") throw new Error("You are already friends.");
  /* The pair keeps exactly one request row, so a declined request is reopened
     rather than inserted again: the insert collided on the pair constraint and
     the inbox card that followed was rejected by RLS ("new row violates
     row-level security policy for table notifications"). */
  const reopen = existing?.status === "declined";
  const requestId = friendRequestId(currentUser.uid, user.uid);
  const requestData = {
    senderId: currentUser.uid,
    senderName: currentUser.displayName || currentUser.email?.split("@")[0] || "User",
    receiverId: user.uid,
    status: "pending",
    createdAt: serverTimestamp()
  };
  const notificationData = {
    type: "friend_request",
    requestId,
    senderId: currentUser.uid,
    senderName: currentUser.displayName || currentUser.email?.split("@")[0] || "User",
    receiverId: user.uid,
    status: "pending",
    createdAt: serverTimestamp()
  };

  const batch = writeBatch(db);
  if (reopen) {
    batch.update(doc(db, "friendRequests", requestId), {
      senderId: requestData.senderId,
      receiverId: requestData.receiverId,
      senderName: requestData.senderName,
      status: "pending",
      respondedAt: null,
    });
  } else {
    batch.set(doc(db, "friendRequests", requestId), requestData);
  }
  batch.set(doc(db, "notifications", user.uid, "items", requestId), notificationData);
  await batch.commit();
  renderAddFriendResults();
}


async function getRequestButtonState(user) {
  if (await areFriends(currentUser.uid, user.uid)) return { label: "Friends", disabled: true };
  const request = await getFriendRequestBetween(currentUser.uid, user.uid);
  if (request?.status === "pending") return { label: request.senderId === currentUser.uid ? "Sent" : "Respond in notifications", disabled: true };
  if (request?.status === "declined") return { label: "Declined", disabled: true };
  return { label: "Add friend", disabled: false };
}

/* =========================================================
   ROLES (owner / admin / member)
   The role/photo kit (caches, sanitizers, badges, lookups) lives in
   js/roles.js and is imported from there.
   ========================================================= */

let roleCacheVersion = 0; // bumped by the live role watcher

async function renderAddFriendResults() {
  if (!addFriendResults || !currentUser) return;
  const term = addFriendSearch?.value.trim().toLowerCase() || "";
  if (!term) {
    addFriendResults.innerHTML = '<span class="search-hint">Start typing to find people.</span>';
    return;
  }

  const termBare = term.replace(/^@+/, "");
  if (!termBare) {
    addFriendResults.innerHTML = '<span class="search-hint">Start typing a username.</span>';
    return;
  }

  // Friend requests are sent by USERNAME — names and emails are never searched.
  // 1) Exact match first (owner of the exact handle always ranks on top).
  // 2) Directory matches (prefix + substring) below.
  const hasExact = (user) =>
    String(user.username || "").replace(/^@+/, "").toLowerCase() === termBare;
  const matches = usersCache.filter((user) => {
    const username = String(user.username || "").replace(/^@+/, "").toLowerCase();
    return username && (username.startsWith(termBare) || username.includes(termBare));
  }).sort((a, b) => {
    const aExact = hasExact(a) ? 0 : 1;
    const bExact = hasExact(b) ? 0 : 1;
    if (aExact !== bExact) return aExact - bExact;
    const aIdx = String(a.username || "").toLowerCase().indexOf(termBare);
    const bIdx = String(b.username || "").toLowerCase().indexOf(termBare);
    if (aIdx !== bIdx) return aIdx - bIdx;
    return String(a.username || "").localeCompare(String(b.username || ""), undefined, { sensitivity: "base" });
  }).slice(0, 20);

  // 3) Direct probe: a user whose username contains the term only partially
  //    may be missing from the directory cache — query the claim directly.
  if (!matches.some(hasExact) && /^[a-z0-9_]{3,24}$/.test(termBare)) {
    try {
      const claim = await getDoc(doc(db, "usernames", termBare));
      if (claim.exists()) {
        const data = claim.data() || {};
        const uid = data.uid || claim.id;
        if (uid !== currentUser.uid && !matches.some((user) => user.uid === uid)) {
          matches.unshift({ uid, username: termBare, name: termBare, __isFriend: friendIds.has(uid) });
        }
      }
    } catch (_) { /* rules deny — directory results are enough */ }
  }

  if (!matches.length) {
    addFriendResults.innerHTML = `<span class="search-hint">No user found for “${escapeHTML(termBare)}”. Usernames are 3–24 characters — ask your friend for their exact @handle.</span>`;
    return;
  }

  if (!matches.length) {
    addFriendResults.innerHTML = `<span class="search-hint">No user found for “${escapeHTML(termBare)}”.</span>`;
    return;
  }

  addFriendResults.innerHTML = matches.map((user) => `
    <article class="add-friend-result" data-user-id="${escapeHTML(user.uid)}">
      <div class="avatar" data-photo-uid="${escapeHTML(user.uid)}">${escapeHTML(firstLetter(user.username))}</div>
      <div class="add-friend-result-info">
        <strong class="af-name">${escapeHTML(String(user.name || "").trim() || `@${String(user.username || "").replace(/^@+/, "")}`)}</strong>
        <small class="af-username">@${escapeHTML(String(user.username || "").replace(/^@+/, ""))}</small>
        <small class="af-state"><span class="role-slot" data-role-uid="${escapeHTML(user.uid)}"></span>ChatBox member</small>
      </div>
      <button class="friend-action result-action" type="button" data-add-user="${escapeHTML(user.uid)}" data-add-username="${escapeHTML(String(user.username || "").replace(/^@+/, ""))}">Add friend</button>
    </article>
  `).join("");

  // Enrich the display name + role from the email-free public mirror (search
  // is username-driven; the real name fills in only if the profile has one).
  await Promise.all(matches.map(async (user) => {
    try {
      const pub = await getDoc(doc(db, "publicProfiles", user.uid));
      if (!pub.exists()) return;
      const pubName = String(pub.data()?.name || "").trim();
      if (pubName && !user.name) {
        const card = addFriendResults.querySelector(`[data-user-id="${CSS.escape(user.uid)}"] .af-name`);
        if (card) card.textContent = pubName;
      }
      // Profile photo (public mirror only — sanitised the same way as avatars).
      const photo = safePhotoURL(pub.data()?.photoURL || "");
      if (photo) {
        const av = addFriendResults.querySelector(`.avatar[data-photo-uid="${CSS.escape(user.uid)}"]`);
        if (av) {
          av.classList.add("has-photo");
          av.innerHTML = `<img src="${escapeHTML(photo)}" alt="" loading="lazy" decoding="async"><span class="avatar-fallback">${escapeHTML(firstLetter(user.username || user.name))}</span>`;
        }
      }

      const role = normalizeRole(pub.data()?.role);
      if (role) {
        const slot = addFriendResults.querySelector(`[data-user-id="${CSS.escape(user.uid)}"] .role-slot`);
        if (slot) slot.innerHTML = roleBadgeHTML(role);
      }
    } catch (_) { /* cosmetic only */ }
  }));

  await Promise.all(matches.map(async (user) => {
    const state = await getRequestButtonState(user);
    const button = addFriendResults.querySelector(`[data-add-user="${CSS.escape(user.uid)}"]`);
    if (button) {
      button.textContent = state.label;
      button.disabled = state.disabled;
    }
  }));
}

let addFriendSearchTimer = null;
addFriendSearch?.addEventListener("input", () => {
  // Debounce so rapid typing doesn't fire a Firestore probe per keystroke.
  clearTimeout(addFriendSearchTimer);
  addFriendSearchTimer = setTimeout(() => renderAddFriendResults(), 220);
});

addFriendResults?.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-add-user]");
  if (!button) {
    // Tapping anywhere else on the row opens that person's profile first —
    // people want to check who they are adding before sending a request.
    const row = event.target.closest("[data-user-id]");
    if (row) {
      const uid = row.dataset.userId;
      const found = usersCache.find((item) => item.uid === uid);
      void openPublicProfile(found || {
        uid,
        username: String(row.querySelector(".af-username")?.textContent || "").replace(/^@+/, "").trim(),
        name: String(row.querySelector(".af-name")?.textContent || "").trim()
      });
    }
    return;
  }
  const uid = button.dataset.addUser;
  // The direct-probe result is intentionally not in usersCache — rebuild it
  // from the username stamped on the button.
  const unameAttr = String(button.dataset.addUsername || "").replace(/^@+/, "");
  const user = usersCache.find((item) => item.uid === uid)
    || { uid, username: unameAttr, name: unameAttr };
  button.disabled = true;
  try {
    await sendFriendRequestTo(user);
  } catch (error) {
    showAppToast(error.message, "error");
    button.disabled = false;
  }
});

async function respondToFriendRequest(requestId, status, senderId) {
  let requestRef = doc(db, "friendRequests", requestId);
  let snapshot = await getDoc(requestRef);
  /* A notification written by an older client stored a generated id instead
     of the request's own id, so the lookup above misses a request that is
     really there. The pair id is derived from the two profiles, so it always
     finds the row and lets the receiver answer it. */
  if (!snapshot.exists() && senderId && currentUser) {
    requestRef = doc(db, "friendRequests", friendRequestId(senderId, currentUser.uid));
    snapshot = await getDoc(requestRef);
  }
  if (!snapshot.exists()) throw new Error("This friend request is no longer available.");
  const request = snapshot.data();
  if (request.receiverId !== currentUser?.uid) throw new Error("Only the receiver can respond.");
  const resolvedId = snapshot.id || requestId;
  await updateDoc(requestRef, { status, respondedAt: serverTimestamp() });
  await setDoc(doc(db, "notifications", currentUser.uid, "items", resolvedId), {
    type: "friend_request",
    requestId: resolvedId,
    senderId: request.senderId,
    senderName: request.senderName || "Someone",
    receiverId: currentUser.uid,
    status
  }, { merge: true });
  if (status === "accepted") {
    await setDoc(doc(db, "friendships", friendshipId(request.senderId, request.receiverId)), {
      user1Id: [request.senderId, request.receiverId].sort()[0],
      user2Id: [request.senderId, request.receiverId].sort()[1],
      createdAt: serverTimestamp()
    });
    friendIds.add(request.senderId);
    friendIds.add(request.receiverId);
    usersCache.forEach((user) => { user.__isFriend = friendIds.has(user.uid); });
    await renderUsers();
  }
}

notificationsList?.addEventListener("click", async (event) => {
  const action = event.target.closest("[data-request-action]");
  const request = event.target.closest("[data-request-id]");
  if (!action || !request) return;
  try {
    const known = incomingRequests.find((entry) => entry.id === request.dataset.requestId) || {};
    await respondToFriendRequest(
      request.dataset.requestId,
      action.dataset.requestAction === "accept" ? "accepted" : "declined",
      known.senderId
    );
  } catch (error) {
    showAppToast(error.message, "error");
  }
});

notificationsBtn?.addEventListener("click", () => {
  const isOpen = !notificationsPanel?.classList.contains("hidden");
  toggleNotifications(!isOpen);
});

closeNotificationsBtn?.addEventListener("click", () => {
  toggleNotifications(false);
});

addFriendBtn?.addEventListener("click", () => {
  const isOpen = !addFriendPanel?.classList.contains("hidden");
  toggleAddFriend(!isOpen);
});

closeAddFriendBtn?.addEventListener("click", () => toggleAddFriend(false));


chatNavBtn?.addEventListener("click", () => {
  updatesPanel?.classList.add("hidden");
  updatesNavBtn?.classList.remove("active");
  notificationsPanel?.classList.add("hidden");
  notificationsBtn?.classList.remove("active");
  addFriendPanel?.classList.add("hidden");
  addFriendBtn?.classList.remove("active");
  chatNavBtn.classList.add("active");
});





/* =========================================================
   REALTIME PRESENCE → src/social/presence.js
   Online state now requires a fresh heartbeat, stale records are swept
   every 30s, and the list re-render is coalesced (see scheduleUserListRender).
   ========================================================= */

/* =========================================================
   AUTH MODE
   ========================================================= */

const authSubtitle = document.getElementById("authSubtitle");

function syncAuthBrand() {
  document.body.dataset.authMode = isRegister ? "signup" : "login";
  const authTitle = document.getElementById("authTitle");
  const authKicker = document.getElementById("authKicker");
  if (authTitle) authTitle.textContent = isRegister ? "Create your account" : "Welcome back";
  if (authKicker) authKicker.textContent = isRegister ? "YOUR FIRST ROOM" : "GOOD TO SEE YOU";
  if (authSubtitle) {
    if (isSupabaseData()) {
      // The card offers Google and email/password side by side; keep the copy
      // neutral so it stays true in both modes (js/auth-password.js owns the
      // per-mode wording once a mode is chosen).
      authSubtitle.innerHTML = "<strong>Sign in with Google, or use your email and password.</strong>";
    } else {
      authSubtitle.innerHTML = isRegister
        ? "<strong>Claim your @handle now — then sign in anywhere with your username and password.</strong>"
        : "<strong>Sign in to pick up where the room left off.</strong>";
    }
  }
}

function animateAuthCard() {
  const card = document.querySelector(".auth-card");
  if (!card) return;
  card.classList.remove("auth-mode-enter");
  void card.offsetWidth;
  card.classList.add("auth-mode-enter");
  window.setTimeout(() => card.classList.remove("auth-mode-enter"), 760);
}

/* ── Inline auth errors, login throttling, method tabs ───────── */

const authInlineError = document.getElementById("authInlineError");

function setAuthFieldError(message) {
  if (authInlineError) {
    authInlineError.textContent = message || "";
    authInlineError.classList.toggle("show", Boolean(message));
  }
  if (message && authMessage) authMessage.textContent = "";
}

/* Client-side throttle: 5 failed attempts per identifier → 15 minute lock.
   The authoritative rate limit belongs on a server; this is the UX guard the
   Firebase free plan allows. */
const LOGIN_LOCK_PREFIX = "chatbox:loginLock:";
const LOGIN_MAX_ATTEMPTS = 5;
const LOGIN_LOCK_MS = 15 * 60 * 1000;

function loginLockKey(identifier) {
  return LOGIN_LOCK_PREFIX + String(identifier || "").trim().toLowerCase();
}

function readLoginLock(identifier) {
  try { return JSON.parse(localStorage.getItem(loginLockKey(identifier)) || "{}") || {}; }
  catch (_) { return {}; }
}

function isLoginLocked(identifier) {
  const record = readLoginLock(identifier);
  return record.until && Number(record.until) > Date.now() ? record : null;
}

function noteLoginFailure(identifier) {
  if (!identifier) return;
  const record = readLoginLock(identifier);
  const expired = record.until && Number(record.until) <= Date.now();
  const count = (expired ? 0 : Number(record.count) || 0) + 1;
  const locked = count >= LOGIN_MAX_ATTEMPTS;
  try {
    localStorage.setItem(loginLockKey(identifier), JSON.stringify({
      count: locked ? 0 : count,
      until: locked ? Date.now() + LOGIN_LOCK_MS : 0
    }));
  } catch (_) {}
}

function noteLoginSuccess(identifier) {
  try { localStorage.removeItem(loginLockKey(identifier)); } catch (_) {}
}

/* Google | Email-Username tabs */
const authTabs = Array.from(document.querySelectorAll("[data-auth-method]"));

function setAuthView(view) {
  const next = view === "google" ? "google" : "password";
  document.body.dataset.authView = next;
  authTabs.forEach((tab) => {
    const active = tab.dataset.authMethod === next;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", String(active));
  });
  if (next === "password") {
    window.setTimeout(() => loginIdentifierInput?.focus(), 60);
  }
}

authTabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    setAuthView(tab.dataset.authMethod);
    setAuthFieldError("");
  });
});

setAuthView("password");

/* Theme panel → src/ui/theme.js (applied on import). */

syncAuthBrand();
animateAuthCard();

toggleAuth?.addEventListener("click", () => {

  // Google sign-up needs no form mode: the account already exists in Clerk.
  if (isSupabaseData()) return;

  isRegister = !isRegister;
  syncAuthBrand();

  nameInput.classList.toggle("hidden", !isRegister);
  usernameInput?.classList.toggle("hidden", !isRegister);
  confirmPasswordInput?.classList.toggle("hidden", !isRegister);
  emailInput.classList.toggle("hidden", !isRegister);
  loginIdentifierInput?.classList.toggle("hidden", isRegister);
  emailInput.required = isRegister;
  if (loginIdentifierInput) loginIdentifierInput.required = !isRegister;
  if (confirmPasswordInput) confirmPasswordInput.required = isRegister;
  if (nameInput) nameInput.required = isRegister;
  if (usernameInput) usernameInput.required = isRegister;
  passwordInput.placeholder = isRegister ? "Create a password" : "Password";
  passwordInput.autocomplete = isRegister ? "new-password" : "current-password";

  if (!isRegister) {
    if (usernameInput) usernameInput.value = "";
    if (confirmPasswordInput) confirmPasswordInput.value = "";
  }

  authSubmit.textContent =
    isRegister ? "Create Account" : "Login";

  toggleAuth.textContent =
    isRegister
      ? "Already have an account? Login"
      : "Create a new account";

  authMessage.textContent = "";
  animateAuthCard();
});

/**
 * Resolve a login identifier: email goes straight through; a username is
 * mapped to its email through two cheap Firestore gets.
 *
 * NOTE: the old Cloud Function path (lookupEmailByUsername) is gone — the
 * project runs on the Spark (free) plan, so that function was never deployed
 * and every username login paid a failing network round-trip (CORS →
 * functions/internal, often 1s+) before falling back. The rules-based path
 * below is the only path now: the claim is public and email-free; the email
 * pointer lives in privateLogin/{uid} (gettable by uid, never listed, never
 * displayed). The email is consumed by the sign-in call only and still
 * requires the correct password afterwards.
 */
async function resolveLoginIdentifier(raw) {
  const value = String(raw || "").trim();
  if (!value) return "";
  if (value.includes("@")) return value.toLowerCase();

  const username = value.replace(/^@+/, "").toLowerCase();
  if (!/^[a-z0-9_]{3,24}$/.test(username)) {
    throw new Error("Usernames use 3–24 letters, numbers or underscores.");
  }

  const claimDoc = await getDoc(doc(db, "usernames", username)).catch(() => null);
  const claim = claimDoc?.data() || {};
  if (!claimDoc?.exists() || !claim.username) {
    throw new Error("No account found with that username or email.");
  }
  const uid = claim.uid || claimDoc.id;
  if (!uid) throw new Error("No account found with that username or email.");

  if (claim.email) {
    return String(claim.email).toLowerCase();
  }

  /* Supabase has no password fallback to finish: the public mirror never
     exposes email and Clerk owns sign-in, so skip the private pointer there
     instead of reading an unmapped path on every username login. */
  if (isSupabaseData()) {
    throw new Error("Username sign-in isn't available on this build — use your email.");
  }

  const pointer = await getDoc(doc(db, "privateLogin", uid)).catch(() => null);
  const email = pointer?.data()?.email || claim.email || "";
  if (!email) throw new Error("Could not resolve that username to an email.");

  return email.toLowerCase();
}


/* =========================================================
   ========================================================= */

let usernameSetupActive = false;
let usernameCheckTimer = null;
let profileSetupSaving = false;
let registrationJustCompleted = false;

function passwordScore(value) {
  const v = String(value || "");
  let score = 0;
  if (v.length >= 6) score += 1;
  if (v.length >= 10) score += 1;
  if (/[a-z]/.test(v) && /[A-Z]/.test(v)) score += 1;
  if (/\d/.test(v) || /[^A-Za-z0-9]/.test(v)) score += 1;
  return Math.min(score, 4);
}

function ensureUsernameModal() {
  let modal = document.getElementById("usernameSetupModal");
  if (modal) return modal;

  modal = document.createElement("div");
  modal.id = "usernameSetupModal";
  modal.className = "username-modal hidden";
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.setAttribute("aria-labelledby", "usernameSetupTitle");
  modal.innerHTML = `
    <div class="username-modal-backdrop"></div>
    <div class="username-modal-card">
      <aside class="onboard-preview" aria-hidden="true">
        <div class="onboard-brand"><img src="assets/dragon.svg" alt=""><span>Chat<b>Box</b></span></div>
        <div class="onboard-avatar" id="usernameSetupAvatar">?</div>
        <div class="onboard-preview-name" id="usernameSetupPreviewName">Your name</div>
        <div class="onboard-preview-handle" id="usernameSetupPreviewHandle">@username</div>
        <div class="onboard-preview-chip"><i></i> Profile preview</div>
        <p>This is what friends see. Your email address is never shown to anyone.</p>
      </aside>
      <div class="onboard-form">
        <div class="username-eyebrow">Step 1 of 1 · One last step</div>
        <h2 id="usernameSetupTitle">Claim your identity</h2>
        <p class="onboard-lede">Finish your profile once — then sign in from anywhere with your username and password. Google stays optional.</p>

        <label class="onboard-field" for="usernameSetupName">
          <span>Display name</span>
          <input id="usernameSetupName" type="text" maxlength="50" autocomplete="name"
                 placeholder="e.g. Ayesha Khan" spellcheck="false">
        </label>
        <small id="usernameSetupNameHint" class="username-hint" role="status">The name friends see next to your messages.</small>

        <label class="onboard-field" for="usernameSetupInput">
          <span>Username</span>
          <div class="username-input-wrap">
            <span class="username-at">@</span>
            <input id="usernameSetupInput" type="text" maxlength="20" autocomplete="off" autocapitalize="none"
                   spellcheck="false" placeholder="username" aria-label="Username">
          </div>
        </label>
        <small id="usernameSetupHint" class="username-hint" role="status">3–20 characters: lowercase letters, numbers or underscores.</small>

        <div id="usernamePasswordBlock" class="onboard-password-block">
          <div class="onboard-pw-col">
            <label class="onboard-field" for="usernameSetupPw">
              <span>Password</span>
              <div class="onboard-pw">
                <input id="usernameSetupPw" type="password" maxlength="72" autocomplete="new-password"
                       placeholder="Create a password" aria-label="Create a password">
                <button class="onboard-eye" type="button" data-eye="usernameSetupPw" aria-label="Show password">Show</button>
              </div>
            </label>
            <div class="onboard-strength" id="usernamePwStrength" aria-hidden="true">
              <i></i><i></i><i></i><i></i>
            </div>
            <small id="usernamePwHint" class="username-hint" role="status">8+ characters with 1 uppercase letter and 1 number.</small>
          </div>
          <div class="onboard-pw-col">
            <label class="onboard-field" for="usernameSetupPw2">
              <span>Confirm password</span>
              <div class="onboard-pw">
                <input id="usernameSetupPw2" type="password" maxlength="72" autocomplete="new-password"
                       placeholder="Repeat password" aria-label="Confirm password">
                <button class="onboard-eye" type="button" data-eye="usernameSetupPw2" aria-label="Show password">Show</button>
              </div>
            </label>
            <small id="usernamePw2Hint" class="username-hint" role="status">Same password again.</small>
          </div>
        </div>

        <button id="usernameSetupClaimBtn" class="username-claim-btn" type="button" disabled>
          Create my profile
        </button>
        <p class="onboard-footnote">Your username can be changed once every 30 days. Be kind — this is a small room.</p>
        <button id="usernameSetupSwitchBtn" class="onboard-switch" type="button">Use another account</button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);

  const nameField = modal.querySelector("#usernameSetupName");
  const input = modal.querySelector("#usernameSetupInput");
  const pwInput = modal.querySelector("#usernameSetupPw");
  const pw2Input = modal.querySelector("#usernameSetupPw2");
  const hint = modal.querySelector("#usernameSetupHint");
  const nameHint = modal.querySelector("#usernameSetupNameHint");
  const pwHint = modal.querySelector("#usernamePwHint");
  const pw2Hint = modal.querySelector("#usernamePw2Hint");
  const strength = modal.querySelector("#usernamePwStrength");
  const passwordBlock = modal.querySelector("#usernamePasswordBlock");
  const avatarPreview = modal.querySelector("#usernameSetupAvatar");
  const previewName = modal.querySelector("#usernameSetupPreviewName");
  const previewHandle = modal.querySelector("#usernameSetupPreviewHandle");
  const claimBtn = modal.querySelector("#usernameSetupClaimBtn");

  const setState = (text, tone) => {
    if (!hint) return;
    hint.textContent = text;
    hint.classList.toggle("ok", tone === "ok");
    hint.classList.toggle("bad", tone === "bad");
  };

  const setNameState = (text, tone) => {
    if (!nameHint) return;
    nameHint.textContent = text;
    nameHint.classList.toggle("ok", tone === "ok");
    nameHint.classList.toggle("bad", tone === "bad");
  };

  const pwState = (text, tone, target = pwHint) => {
    if (!target) return;
    target.textContent = text;
    target.classList.toggle("ok", tone === "ok");
    target.classList.toggle("bad", tone === "bad");
  };

  const validateName = (value) => {
    const name = value.trim().replace(/\s+/g, " ");
    if (!name) return { ok: false, name };
    if (name.length < 2) return { ok: false, name, short: true };
    if (name.length > 50) return { ok: false, name, long: true };
    return { ok: true, name };
  };

  const passwordProblem = (value) => {
    const v = String(value || "");
    if (v.length < 8) return "Use at least 8 characters.";
    if (!/[A-Z]/.test(v)) return "Add at least 1 uppercase letter.";
    if (!/[0-9]/.test(v)) return "Add at least 1 number.";
    return "";
  };

  const validateLocal = (value) => {
    const uname = value.trim().replace(/^@+/, "").toLowerCase();
    if (!uname) return { ok: false, uname };
    if (!/^[a-z0-9_]{3,20}$/.test(uname)) {
      setState("Usernames use 3–20 lowercase letters, numbers or underscores.", "bad");
      return { ok: false, uname };
    }
    return { ok: true, uname };
  };

  const passwordsValid = () => {
    /* The block is hidden for accounts that already have a password (email /
       password sign-ups). When it is visible the two fields are mandatory. */
    if (passwordBlock?.classList.contains("hidden")) return { ok: true };
    const p1 = pwInput?.value || "";
    const p2 = pw2Input?.value || "";
    const problem = passwordProblem(p1);
    if (problem) return { ok: false, problem };
    if (!p2) return { ok: false, problem: "Repeat the password to confirm it." };
    if (p1 !== p2) return { ok: false, mismatch: true };
    return { ok: true };
  };

  const paintStrength = () => {
    if (!strength) return;
    const score = passwordScore(pwInput?.value || "");
    strength.dataset.score = String(score);
    if (!pwInput?.value) return;
    pwState(
      ["Too short", "Weak — add more characters", "Okay — add a number or symbol", "Good password", "Strong password"][score],
      score >= 3 ? "ok" : score <= 1 ? "bad" : ""
    );
  };

  const paintPreview = () => {
    const name = (nameField?.value || "").trim().replace(/\s+/g, " ");
    const uname = (input?.value || "").trim().replace(/^@+/, "").toLowerCase();
    if (previewName) previewName.textContent = name || "Your name";
    if (previewHandle) previewHandle.textContent = uname ? `@${uname}` : "@username";
    if (avatarPreview) avatarPreview.textContent = firstLetter(name || uname || "?");
  };

  // Set by the async Firestore availability check.
  let unameAvailable = false;

  const refreshClaimGate = () => {
    if (!claimBtn) return;
    const nameOk = validateName(nameField?.value || "").ok;
    const unameOk = /^[a-z0-9_]{3,20}$/.test((input?.value || "").trim().replace(/^@+/, "").toLowerCase());
    const pw = passwordsValid();
    claimBtn.disabled = !(nameOk && unameOk && pw.ok && unameAvailable);
    if (pwInput?.value || pw2Input?.value) {
      if (pw.mismatch) pwState("Passwords do not match.", "bad", pw2Hint);
      else if (!pw.ok) pwState(pw.problem || "Check your password.", "bad", pwHint);
      else pwState("Passwords match.", "ok", pw2Hint);
    }
  };

  nameField?.addEventListener("input", () => {
    const check = validateName(nameField.value);
    paintPreview();
    if (!nameField.value.trim()) setNameState("The name friends see next to your messages.", "");
    else if (!check.ok && check.short) setNameState("Use at least 2 characters.", "bad");
    else if (!check.ok && check.long) setNameState("Keep it at 50 characters or fewer.", "bad");
    else setNameState(`Looking good, ${check.name}.`, "ok");
    refreshClaimGate();
  });

  input?.addEventListener("input", () => {
    clearTimeout(usernameCheckTimer);
    unameAvailable = false;
    if (claimBtn) claimBtn.disabled = true;
    paintPreview();
    const { ok, uname } = validateLocal(input.value);
    if (!ok || !uname) return;
    setState("Checking availability…", "");
    usernameCheckTimer = setTimeout(async () => {
      try {
        const claim = await getDoc(doc(db, "usernames", uname));
        if (claim.exists()) {
          unameAvailable = false;
          setState("That username is already taken.", "bad");
        } else {
          unameAvailable = true;
          setState(`@${uname} is available!`, "ok");
        }
      } catch (_) {
        unameAvailable = false;
        setState("Could not check availability — try again.", "bad");
      }
      refreshClaimGate();
    }, 400);
  });

  pwInput?.addEventListener("input", () => {
    paintStrength();
    refreshClaimGate();
  });
  pw2Input?.addEventListener("input", refreshClaimGate);

  modal.querySelectorAll(".onboard-eye").forEach((button) => {
    button.addEventListener("click", () => {
      const field = modal.querySelector(`#${button.dataset.eye}`);
      if (!field) return;
      const show = field.type === "password";
      field.type = show ? "text" : "password";
      button.textContent = show ? "Hide" : "Show";
      button.setAttribute("aria-label", show ? "Hide password" : "Show password");
    });
  });

  modal.querySelector("#usernameSetupSwitchBtn")?.addEventListener("click", async () => {
    modal.classList.add("hidden");
    usernameSetupActive = false;
    profileSetupSaving = false;
    try { await window.ChatBoxAuth.signOut(); } catch (_) {}
    if (!isChatPage) window.location.replace("index.html");
  });

  claimBtn?.addEventListener("click", async () => {
    const user = currentUser || ChatBoxAuth.user();
    if (!user || !input || !claimBtn) return;
    const nameCheck = validateName(nameField?.value || "");
    if (!nameCheck.ok) {
      nameField?.focus();
      setNameState("Choose a display name first.", "bad");
      return;
    }
    const { ok, uname } = validateLocal(input.value);
    if (!ok || !uname) return;
    claimBtn.disabled = true;
    claimBtn.textContent = "Saving…";
    profileSetupSaving = true;
    const name = nameCheck.name;

    // 1) Claim the handle first. Create-only, so a race can never overwrite
    //    someone else's username.
    try {
      await setDoc(doc(db, "usernames", uname), {
        uid: user.uid,
        username: uname,
        usernameChangedAt: null,
        createdAt: serverTimestamp()
      });
    } catch (error) {
      const code = String(error?.code || "");
      profileSetupSaving = false;
      claimBtn.textContent = "Create my profile";
      const taken =
        code.includes("permission-denied") ||
        code.includes("already-exists") ||
        code === "23505" ||
        /duplicate key|already exists/i.test(String(error?.message || ""));
      if (taken) {
        unameAvailable = false;
        setState("That username is already taken — pick another.", "bad");
      } else {
        setState("Could not claim the username — check your connection.", "bad");
        claimBtn.disabled = false;
      }
      return;
    }

    // 3) Persist the public identity everywhere it is read from.
    try {
      try { await updateProfile(user, { displayName: name }); } catch (_) {}
      await setDoc(doc(db, "users", user.uid), { username: uname, name }, { merge: true });
      await syncPublicProfile(user.uid, { username: uname, name, usernameChangedAt: null });
      if (user.email && !isSupabaseData()) {
        await setDoc(doc(db, "privateLogin", user.uid), { email: user.email }, { merge: true }).catch(() => {});
      }
    } catch (error) {
      console.warn("Profile save incomplete:", error?.message || error);
    }

    myProfile.username = uname;
    myProfile.name = name;
    if (myName) {
      myName.textContent = name.toLowerCase() !== uname.toLowerCase() ? `${name} / ${uname}` : uname;
    }
    if (myAvatar) myAvatar.textContent = firstLetter(name || uname);

    /* 4) Give the account a password so it can also sign in without Google.
       Done last: if anything above failed, no half-applied credential is left
       behind. An account that already has one keeps it untouched. */
    let passwordSaved = false;
    let passwordError = "";
    const clerkUser = window.ChatBoxAuth?.user ? window.ChatBoxAuth.user() : null;
    if (clerkUser && clerkUser.passwordEnabled !== true) {
      try {
        await clerkUser.updatePassword({ newPassword: pwInput?.value || "" });
        passwordSaved = true;
      } catch (error) {
        passwordError = (error && error.message) || "the password could not be saved";
      }
    }

    profileSetupSaving = false;
    modal.classList.add("hidden");
    usernameSetupActive = false;
    claimBtn.textContent = "Create my profile";

    if (passwordError) {
      showAppToast(`Profile ready. Password not saved: ${passwordError}`, "error");
    } else {
      showAppToast(passwordSaved ? "Profile ready — sign in with your username or Google." : "Profile ready.", "success");
    }

    // For newly created/first-time setup, show welcome note after profile setup.
    try { maybeShowWelcomePopup(user); } catch (_) {}

    if (!isChatPage) window.location.replace("chat.html");
  });

  return modal;
}

function openUsernameSetup(user) {
  if (!user) return;
  const modal = ensureUsernameModal();
  if (usernameSetupActive && !modal.classList.contains("hidden")) return;
  usernameSetupActive = true;
  // Identity comes first: clear any welcome/announcement overlay that would
  // otherwise sit on top of (or distract from) the claim card.
  document.querySelectorAll(".update-popup-overlay.show").forEach((el) => el.classList.remove("show"));
  removeIdentityBanner();

  const nameField = modal.querySelector("#usernameSetupName");
  const input = modal.querySelector("#usernameSetupInput");
  const hint = modal.querySelector("#usernameSetupHint");
  const passwordBlock = modal.querySelector("#usernamePasswordBlock");
  const claimBtn = modal.querySelector("#usernameSetupClaimBtn");

  // Fresh user on a shared device: never leak the previous account's input.
  if (modal.dataset.uid !== user.uid) {
    modal.dataset.uid = user.uid;
    if (nameField) nameField.value = "";
    if (input) input.value = "";
    modal.querySelectorAll('.onboard-pw input').forEach((field) => { field.value = ""; });
    modal.querySelectorAll('.onboard-pw input').forEach((field) => { field.type = "password"; });
    const strength = modal.querySelector("#usernamePwStrength");
    if (strength) strength.dataset.score = "0";
  }

  /* A Google account has no password yet, so the card collects one (password +
     confirmation). Accounts that already sign in with a password keep the block
     hidden — asking them to type a new one here would be misleading. */
  const clerkUser = window.ChatBoxAuth?.user ? window.ChatBoxAuth.user() : null;
  passwordBlock?.classList.toggle("hidden", Boolean(clerkUser && clerkUser.passwordEnabled === true));
  if (claimBtn) claimBtn.textContent = "Create my profile";

  /* Nothing is prefilled on purpose: the person chooses both the display name
     and the handle here, and the account does not exist without them. */
  if (nameField) nameField.dispatchEvent(new Event("input"));
  if (hint) hint.textContent = "3–20 characters: lowercase letters, numbers or underscores.";

  if (claimBtn) claimBtn.disabled = true;
  modal.classList.remove("hidden");
  setTimeout(() => (nameField?.value.trim() ? input : nameField)?.focus(), 80);
}

/* Persistent fallback: never strand a signed-in account without an identity. */
function removeIdentityBanner() {
  const el = document.getElementById("identityBanner");
  if (el) el.remove();
}

function showIdentityBanner() {
  if (!isChatPage || document.getElementById("identityBanner")) return;
  const btn = document.createElement("button");
  btn.id = "identityBanner";
  btn.type = "button";
  btn.className = "identity-banner";
  btn.textContent = "Finish setting up your profile →";
  btn.addEventListener("click", () => openUsernameSetup(currentUser || ChatBoxAuth.user()));
  document.body.appendChild(btn);
}

/* =========================================================
   LOGIN / REGISTER
   ========================================================= */

/* =========================================================
   GOOGLE AUTH + PASSWORD RESET
   ========================================================= */

async function hasUsername(user) {
  if (!user) return false;
  try {
    const own = await getDoc(doc(db, "users", user.uid));
    const uname = String(own.exists() ? own.data()?.username : "").replace(/^@+/, "").toLowerCase();
    if (uname && /^[a-z0-9_]{3,20}$/.test(uname)) return true;
    // Fall back to scanning the directory for this uid (claim without profile write).
    const claims = await getDocs(query(collection(db, "usernames"), where("uid", "==", user.uid)));
    return !claims.empty;
  } catch (_) {
    return false;
  }
}

/* Merge fields into the email-free public mirror used by the sidebar, badges
   and presence. Fire-and-forget: a failed mirror write must never block a
   sign-in. */
function syncPublicProfile(uid, fields) {
  if (!uid || !fields || !Object.keys(fields).length) return Promise.resolve();
  return setDoc(doc(db, "publicProfiles", uid), fields, { merge: true }).catch((e) => {
    console.warn("Public profile sync skipped:", e?.message || e);
  });
}

googleAuthBtn?.addEventListener("click", async () => {
  authMessage.textContent = "";
  authMessage.classList.remove("success");

  /* Google sign-in is the only sign-in: Clerk owns the session. */
  if (!window.ChatBoxAuth || !window.ChatBoxAuth.usesClerk()) {
    authMessage.textContent = "Sign-in is not configured on this page — reload and try again.";
    return;
  }
  googleAuthBtn.disabled = true;
  try {
    authMessage.textContent = "Opening Google sign-in…";
    await window.ChatBoxAuth.signInWithGoogle();
  } catch (error) {
    console.error("Clerk Google sign-in error:", error);
    authMessage.textContent = window.ChatBoxAuth.friendly(error);
  } finally {
    googleAuthBtn.disabled = false;
  }
});

/* =========================================================
   NEW-STACK SIGN-IN (Clerk)
   ---------------------------------------------------------
   The Firebase email/password form cannot produce a Clerk session, so on the
   new stack it is replaced by the Google button plus one explicit way back to
   the classic backend for accounts that have not signed in with Google yet.
   ========================================================= */

/* ── Signed in, but no ChatBox profile ─────────────────────
   A Clerk session without a profile row used to bounce between chat.html
   and this card forever. Say what happened, let the user retry the server
   call, and keep classic sign-in one click away. */

function stackIssueMessage(reason) {
  const r = String(reason || "").toLowerCase();
  if (r.includes("claim function")) {
    return "Google sign-in worked, but the database is missing the profile-claim function. Run migration 06, then try again.";
  }
  if (r.includes("missing a column") || r.includes("missing a table") || r.includes("migrations 01")) {
    return "Google sign-in worked, but ChatBox could not create your profile because the database is not fully set up. Apply the pending Supabase migrations, then try again.";
  }
  if (r.includes("claimed by another")) {
    return "Google sign-in worked, but this email already belongs to a ChatBox profile linked to a different sign-in. Sign in with the Google account that owns that profile.";
  }
  if (r.includes("no email")) {
    return "Google did not share an email address with ChatBox. Allow email sharing in the Google prompt and try again.";
  }
  if (r.includes("not verified")) {
    return "Your Google email is not verified, so ChatBox cannot attach it to a profile. Verify the email with Google first.";
  }
  if (r.includes("not signed in") || r.includes("unauthorized") || r.includes("expired")) {
    return "Your Google session ended before ChatBox could read it. Sign in again.";
  }
  if (r.includes("could not create a profile")) {
    return "Google sign-in worked, but your ChatBox profile could not be created. Try again in a moment; if it keeps failing, reload and try again.";
  }
  return (
    "Google sign-in worked, but ChatBox could not open your profile. Try again — if it keeps failing, reload and try again." +
    (reason ? " (" + String(reason) + ")" : "")
  );
}

function showStackProblem(message, busy) {
  const panel = document.getElementById("stackSigninProblem");
  const text = document.getElementById("stackSigninProblemText");
  if (!panel || !text) return;
  text.textContent = message || "";
  panel.hidden = false;
  const note = document.getElementById("stackSignin");
  if (note) note.hidden = true;
  const retry = document.getElementById("stackRetryBtn");
  if (retry) {
    retry.disabled = Boolean(busy);
    retry.textContent = busy ? "Trying…" : "Try again";
  }
}

async function retryStackProfile() {
  if (!window.ChatBoxAuth) return;
  showStackProblem("Trying again…", true);
  try {
    const result = await window.ChatBoxAuth.link(true);
    if (result && result.linked) {
      try { sessionStorage.removeItem("chatbox:stackIssue"); } catch (_) {}
      window.location.href = "chat.html";
      return;
    }
    showStackProblem(stackIssueMessage(result && result.reason));
  } catch (error) {
    showStackProblem(stackIssueMessage(window.ChatBoxAuth.friendly(error)));
  }
}

document.getElementById("stackRetryBtn")?.addEventListener("click", retryStackProfile);

/* Sign-in methods: Google and email/password are both shown on the card
   (see js/auth-password.js), so nothing is hidden here. */

/* Explain an unlinked session on the card itself: chat.html redirects here
   with ?stack=unlinked, and a returning Clerk session that still has no
   profile is reported without waiting for another Google round-trip. */
(function watchStackSignin() {
  if (!isSupabaseData() || !window.ChatBoxAuth) return;

  const flagged = new URLSearchParams(location.search).get("stack") === "unlinked";
  let storedReason = "";
  try {
    storedReason = (JSON.parse(sessionStorage.getItem("chatbox:stackIssue") || "{}") || {}).reason || "";
  } catch (_) { storedReason = ""; }

  if (flagged) showStackProblem(stackIssueMessage(storedReason));

  window.ChatBoxAuth.ready()
    .then((result) => {
      if (!window.ChatBoxAuth.user()) {
        if (flagged) showStackProblem("Your Google session ended before ChatBox could read it. Sign in again.");
        return;
      }
      if (window.ChatBoxAuth.profile()) {
        try { sessionStorage.removeItem("chatbox:stackIssue"); } catch (_) {}
        return;
      }
      showStackProblem(stackIssueMessage((result && result.reason) || storedReason));
    })
    .catch((error) => {
      if (flagged) showStackProblem(stackIssueMessage((error && error.message) || storedReason));
    });
})();


/* =========================================================
   ACCOUNT SESSION GUARD
   ========================================================= */

let accountSessionGuardTimer = null;
let accountSessionGuardRunning = false;

async function checkAccountSession() {
  const user = ChatBoxAuth.user();
  if (!user || accountSessionGuardRunning) return;
  accountSessionGuardRunning = true;
  try {
    // Force a token refresh so Firebase Auth immediately detects an account
    // that an administrator has deleted or disabled.
    await user.getIdToken(true);
  } catch (error) {
    const code = error?.code || "";
    if ([
      "auth/user-token-expired",
      "auth/user-disabled",
      "auth/user-not-found",
      "auth/invalid-user-token"
    ].includes(code)) {
      console.warn("Account is no longer active; signing out.", code);
      clearInterval(accountSessionGuardTimer);
      accountSessionGuardTimer = null;
      await signOut(auth);
      if (isChatPage) window.location.replace("index.html?account=removed");
    }
  } finally {
    accountSessionGuardRunning = false;
  }
}

function startAccountSessionGuard() {
  clearInterval(accountSessionGuardTimer);
  accountSessionGuardTimer = null;
  // Nothing to guard on the new stack: there is no Firebase user to refresh.
  if (isSupabaseData() || !ChatBoxAuth.user()) return;
  void checkAccountSession();
  accountSessionGuardTimer = setInterval(checkAccountSession, 60000);
}

/* =========================================================
   AUTH STATE
   ========================================================= */

/* =========================================================
   LEGACY ACCOUNT MIGRATION
   Accounts created before the username/privacy system (or whose writes
   failed under the old rules) get their username claim + public profile
   mirror seeded automatically the first time they sign in.
   ========================================================= */

async function ensureLegacyAccountRecords(user) {
  if (!user) return;
  try {
    const profileSnap = await getDoc(doc(db, "users", user.uid));
    const data = profileSnap.exists() ? (profileSnap.data() || {}) : {};

    // 1) Seed the username claim when missing.
    const username = String(data.username || "").replace(/^@+/, "").toLowerCase();
    if (username && /^[a-z0-9_]{3,24}$/.test(username)) {
      const claimRef = doc(db, "usernames", username);
      const claim = await getDoc(claimRef).catch(() => null);
      if (claim && !claim.exists()) {
        // create-only: if another user already claimed this handle, the rules
        // reject the write and we leave the existing claim untouched.
        await setDoc(claimRef, {
          uid: user.uid,
          username,
          usernameChangedAt: data.usernameChangedAt ?? null,
          createdAt: serverTimestamp()
        }).catch(() => {});
      }
    }

    // 2) Seed the public profile mirror when missing.
    const mirrorRef = doc(db, "publicProfiles", user.uid);
    const mirror = await getDoc(mirrorRef).catch(() => null);
    if (mirror && !mirror.exists()) {
      await syncPublicProfile(user.uid, {
        uid: user.uid,
        username,
        name: data.name || user.displayName || "User",
        photoURL: data.photoURL || "",
        bio: data.bio || "",
        online: false,
        createdAt: data.createdAt || serverTimestamp(),
        usernameChangedAt: data.usernameChangedAt ?? null
      }).catch(() => {});
    }

    // 3) Copy a claim's username onto the private profile when only the
    //    claim knows it (pre-registration profiles).
    if (username && !data.username) {
      await setDoc(doc(db, "users", user.uid), { username }, { merge: true }).catch(() => {});
    }
  } catch (error) {
    console.warn("Legacy account migration skipped:", error?.message || error);
  }
}

/* Realtime listeners for the chat page. Started before any profile read so
   friends, groups and warnings show up immediately after login. */
function startChatDataListeners(user) {
  updateVerificationBadge();
  startOwnProfileGuard();
  startWarningsListener(user);
  startUsersListener();
  startFriendshipsListener();
  startFriendRequestListener();
  startGroupListener();
  void setMyPresence(true);
}

async function handleAuthUser(user) {

    if (!user) {
      clearInterval(accountSessionGuardTimer);
      accountSessionGuardTimer = null;
      accountSessionGuardRunning = false;
      clearInterval(supabaseProfileGuardTimer);
      supabaseProfileGuardTimer = null;
      if (new URLSearchParams(window.location.search).get("account") === "removed" && authMessage) {
        authMessage.classList.add("success");
        authMessage.textContent = "This account is no longer available. Please contact the administrator if you think this was a mistake.";
      }
    }

    if (user) {

      currentUser = user;
      // A password link inside the onboarding flow re-fires this callback.
      // Let the flow finish its writes and navigate on its own.
      if (profileSetupSaving) return;

      // Fire the realtime listeners first. Everything below reads profile
      // documents, and on a cold connection those reads took up to 20s — long
      // enough that the list sat on "Loading users..." before anything ran.
      if (isChatPage) startChatDataListeners(user);
      // Warm the verified-state helper immediately (Google accounts are
      // verified by Google; others may already have the mirror flag set).
      // One mirror read serves both the verified flag and the role — this
      // used to be two sequential reads of the same document.
      let mirrorData = null;
      try {
        const mirrorSnap = await getDoc(doc(db, "publicProfiles", user.uid));
        mirrorData = mirrorSnap.exists() ? (mirrorSnap.data() || {}) : null;
        if (mirrorData?.emailVerified === true) myProfile.emailVerified = true;
      } catch (_) {}
      startAccountSessionGuard();
      // Resolve my role early (drives the admin nav + own badge) then watch it live.
      // The linked profile is authoritative: the mirror read can arrive empty
      // on a cold boot, which used to leave a real admin without the nav.
      // Never overwrite a known role with an unresolved "" — a second boot
      // event (or a slow mirror read) used to hide the admin nav again.
      const resolvedRole = normalizeRole(mirrorData?.role) || normalizeRole(user.role);
      if (resolvedRole) roleCache.set(user.uid, resolvedRole);
      isAdmin = isConfiguredAdmin(user.uid);
      adminNavBtn?.classList.toggle("hidden", !isAdmin);
      startRoleWatch();


      // Allow unverified users into the app. Messaging is gated separately.
      if (!isChatPage) {
        // Google accounts without a username must set one up first.
        // (Registration just wrote one — never race it.)
        if (!registrationJustCompleted && !(await hasUsername(user))) {
          openUsernameSetup(user);
          return;
        }
        window.location.replace("chat.html");
        return;
      }

      // Username gate — the listeners above are already painting the sidebar.
      if (!registrationJustCompleted && !(await hasUsername(user))) {
        openUsernameSetup(user);
      }


      let name = user.displayName || user.email?.split("@")[0] || "User";
      let usernameLabel = "";
      try {
        const ownSnap = await getDoc(doc(db, "users", user.uid));
        if (ownSnap.exists()) {
          const own = ownSnap.data() || {};
          name = resolveUserDisplayName({ ...own, displayName: user.displayName, email: user.email });
          usernameLabel = String(own.username || "").replace(/^@+/, "");
        }
      } catch (_) {}

      // No username on the profile: guarantee the claim card is reachable even
      // if the earlier gate was skipped by a race or a stale cached bundle.
      if (!usernameLabel) {
        const openCard = document.getElementById("usernameSetupModal");
        if (!openCard || openCard.classList.contains("hidden")) {
          showIdentityBanner();
          window.setTimeout(() => {
            const card = document.getElementById("usernameSetupModal");
            if (card && !card.classList.contains("hidden")) return;
            openUsernameSetup(user);
          }, 800);
        }
      }

      myName.textContent = usernameLabel && name.toLowerCase() !== usernameLabel.toLowerCase()
        ? `${name} / ${usernameLabel}`
        : (usernameLabel || name);

      myAvatar.textContent =
        firstLetter(usernameLabel || name);
      myAvatar.setAttribute("data-fallback", firstLetter(usernameLabel || name));
      void lookupPhoto(user.uid).then((url) => {
        if (url && myAvatar) {
          myAvatar.classList.add("has-photo");
          myAvatar.innerHTML = `<img src="${escapeHTML(url)}" alt="" decoding="async"><span class="avatar-fallback">${escapeHTML(firstLetter(usernameLabel || name))}</span>`;
        }
        // Mirror the photo onto the nav-rail profile icon.
        const navAvatar = document.getElementById("navProfileAvatar");
        if (navAvatar && url) {
          navAvatar.classList.add("has-photo");
          navAvatar.innerHTML = `<img src="${escapeHTML(url)}" alt="" decoding="async">`;
        }
      });


      /*
       IMPORTANT FIX:

       Every logged-in user gets a Firestore
       profile document.
      */

      // Enforcement: banned accounts are locked out, suspensions are timed.
      // On the new stack js/data.js routes this read to public.profiles; the
      // Clerk boot already checked it before starting any listener.
      try {
        const profileSnap = await getDoc(doc(db, "users", user.uid));
        const restriction = getAccountRestriction(profileSnap.exists() ? profileSnap.data() : null);
        if (restriction) {
          showAccountRestriction(restriction);
          // Keep watching so an admin lift reboots the app (the boot returned
          // before the normal guard/listeners were started).
          startOwnProfileGuard();
          return;
        }
      } catch (error) {
        console.error("Restriction check failed:", error);
      }

      // Sync verification flag only when Auth actually verified the email.
      // Google accounts are verified by Google — persist that so the badge
      // and composer never lock them out.
      if (isTrustedVerified(user)) {
        try {
          await setDoc(doc(db, "users", user.uid), { emailVerified: true }, { merge: true });
          void syncPublicProfile(user.uid, { emailVerified: true });
        } catch (error) {
          console.error("Could not sync verification status:", error);
        }
      }

      // Backfill username claim + public mirror for older accounts.
      void ensureLegacyAccountRecords(user);

      updateVerificationBadge();
      // Never bury the identity setup under the welcome/announcement popup:
      // the claim card must be the first thing a new account sees.
      if (!usernameSetupActive) {
        const welcomed = maybeShowWelcomePopup(user);
        if (!welcomed) void checkUnseenAnnouncementPopup(user);
      }

      try {

        await setDoc(
          doc(db, "users", user.uid),
          {

            uid: user.uid,

            name: name,

            email: user.email || "",

            online: true,

            lastSeen: serverTimestamp()

          },

          {
            merge: true
          }
        );

      }

      catch (error) {

        console.error(
          "Could not save user profile:",
          error
        );

        if (authMessage) {
          authMessage.textContent =
            "Login successful, but Firestore profile could not be saved. Check Firestore rules.";
        }

      }


      /*
       Start REALTIME users listener
      */

    }

    else {

      unsubscribeOwnProfile?.();
      unsubscribeOwnProfile = null;
      currentUser = null;
      isAdmin = false;
      adminNavBtn?.classList.add("hidden");


      if (isChatPage) {
        window.location.replace("index.html");
        return;
      }


      if (unsubscribeUsers) {

        unsubscribeUsers();

        unsubscribeUsers = null;

      }

      stopAllPresenceListeners();
      unsubscribeFriendships.forEach((unsubscribe) => unsubscribe());
      unsubscribeFriendships = [];
      friendIds.clear();
      unsubscribeFriendRequests?.();
      unsubscribeFriendRequests = null;


      if (unsubscribeMessages) {

        unsubscribeMessages();

        unsubscribeMessages = null;

      }

    }

  }

/* Which stack drives the boot.

   Firebase: the existing listener, unchanged.

   Supabase (data=supabase): the Clerk session is the identity. The claim
   (api/link.js) has already mapped it to the migrated profile, so the app user
   is that profile and its id — the Firebase uid every migrated row still uses.
   That is what lets every listener below keep keying on `user.uid`. */
if (isSupabaseData() && window.ChatBoxAuth) {
  (async () => {
    try {
      let linkResult = await window.ChatBoxAuth.ready().catch(() => null);
      let profile = window.ChatBoxAuth.profile();
      const clerkUser = window.ChatBoxAuth.user();
      /* The first boot after the Google redirect can run before the session is
         usable, and a token minted during the handshake can be rejected once
         by the verifier. A brand-new account therefore used to land here with
         no profile and get ejected back to the login card — which also left it
         with no username, so the "claim your identity" card appeared instead
         of the chat. Give the server a few tries before ejecting anyone. */
      for (let attempt = 0; !profile && clerkUser && attempt < 3; attempt += 1) {
        if (attempt) await new Promise((resolve) => setTimeout(resolve, 700));
        linkResult = await window.ChatBoxAuth.link(true).catch(() => null);
        profile = window.ChatBoxAuth.profile();
      }
      if (!clerkUser) {
        await handleAuthUser(null);
        return;
      }
      if (profile) {
        /* Enforce the Supabase flags before any listener or presence write
           starts. The guard immediately re-reads the row, so a timed
           suspension can replace the basic screen with its real date. */
        const restriction = getAccountRestriction(profile);
        if (restriction) {
          applyAccountRestriction(restriction);
          startSupabaseProfileGuard(profile.id);
          return;
        }
      }
      if (!profile) {
        /* Signed in, but the server could not attach or create a profile.
           Bounce to the login card with the reason, so the next attempt can
           explain itself instead of looping through Google forever. */
        const reason =
          (linkResult && linkResult.reason) ||
          window.ChatBoxAuth.lastReason() ||
          (window.ChatBoxAuth.lastError() && window.ChatBoxAuth.lastError().message) ||
          "your ChatBox profile could not be opened";
        try {
          sessionStorage.setItem("chatbox:stackIssue", JSON.stringify({ reason: String(reason), at: Date.now() }));
        } catch (_) {}
        // Only the chat shell navigates. Redirecting from the landing page
        // would reload it with the same reason and loop forever; there the
        // login card renders the explanation itself (55-login.js).
        if (isChatPage) window.location.replace("index.html?stack=unlinked");
        return;
      }
      /* The handle is chosen by the person, so a profile without one is not
         finished. Gate on the row we already hold, before the shell starts
         painting: a brand-new Google sign-up must land on the identity card,
         not in the chat with an empty identity. */
      if (!String(profile.username || "").trim()) {
        openUsernameSetup({
          uid: profile.id,
          displayName: profile.name || clerkUser.fullName || "",
          email: (clerkUser.primaryEmailAddress && clerkUser.primaryEmailAddress.emailAddress) || profile.email || "",
        });
      }

      await handleAuthUser({
        uid: profile.id,
        displayName: profile.name || clerkUser.fullName || "",
        email: (clerkUser.primaryEmailAddress && clerkUser.primaryEmailAddress.emailAddress) || profile.email || "",
        photoURL: profile.photo_url || "",
        emailVerified: !!profile.email_verified,
        role: profile.role || "",
        providerData: [],
        isClerk: true,
        getIdToken: () => window.ChatBoxAuth.token(),
      });
    } catch (error) {
      console.error("Clerk boot failed:", error);
      await handleAuthUser(null);
    }
  })();
} else {
}


/* =========================================================
   LOGOUT
   ========================================================= */

logoutBtn?.addEventListener(
  "click",
  async () => {
    if (logoutBtn) logoutBtn.disabled = true;
    try {
      if (currentUser) {
        void setMyPresence(false).catch((error) => {
          console.warn("Presence cleanup failed during logout:", error.message);
        });
      }
      if (isSupabaseData() && window.ChatBoxAuth) {
        await window.ChatBoxAuth.signOut();
        await handleAuthUser(null);
      } else {
        await signOut(auth);
      }
    }
    catch (error) {
      console.error(error);
      if (ChatBoxAuth.user() && !isSupabaseData()) {
        try {
          await signOut(auth);
        } catch (signOutError) {
          console.error("Logout failed:", signOutError);
        }
      }
    }
  }
);


/* =========================================================
   REALTIME FRIENDSHIPS
   ========================================================= */

function startFriendshipsListener() {
  unsubscribeFriendships.forEach((unsubscribe) => unsubscribe());
  unsubscribeFriendships = [];
  friendIds.clear();
  if (!currentUser) return;

  const listen = (field) => onSnapshot(
    query(collection(db, "friendships"), where(field, "==", currentUser.uid)),
    (snapshot) => {
      snapshot.docs.forEach((item) => {
        const data = item.data() || {};
        const friendId = field === "user1Id" ? data.user2Id : data.user1Id;
        if (friendId) friendIds.add(friendId);
      });
      usersCache.forEach((user) => { user.__isFriend = friendIds.has(user.uid); });
      // Start unread listeners for any newly-confirmed friends.
      // This runs after friendIds is updated so the gate in refreshPresenceListeners
      // now passes for these UIDs.
      for (const uid of friendIds) {
        watchUnreadCount(uid);
      }
      debounceRenderUserList();
    },
    (error) => console.warn(`Friendship listener (${field}) unavailable:`, error.message)
  );

  unsubscribeFriendships.push(listen("user1Id"), listen("user2Id"));
}

/* =========================================================
   REAL USERS (email-free username directory)
   ---------------------------------------------------------
   The sidebar is built from `usernames/{username}` claims —
   profile documents (which contain emails) are never read for
   other users. Public previews use the `publicProfiles` mirror.
   ========================================================= */

function startUsersListener() {

  if (unsubscribeUsers) {
    unsubscribeUsers();
    unsubscribeUsers = null;
  }

  const claimsRef = collection(db, "usernames");

  unsubscribeUsers = onSnapshot(
    claimsRef,
    (snapshot) => {

      clearTimeout(usersFallbackTimer);

      const nextUsers = [];

      snapshot.forEach((item) => {
        const data = item.data() || {};
        const uid = data.uid || item.id;
        const username = String(data.username || item.id).replace(/^@+/, "").toLowerCase();

        // Don't show current user
        if (!currentUser || uid === currentUser.uid) return;

        nextUsers.push({
          uid,
          name: username,
          username,
          __isFriend: false
        });
      });

      nextUsers.sort((a, b) =>
        (a.username || "").localeCompare(b.username || "", undefined, { sensitivity: "base" })
      );

      usersCache = nextUsers.map((user) => ({ ...user, __isFriend: friendIds.has(user.uid) }));

      refreshPresenceListeners();
      void reconcileIncomingRequests();
      renderUsers();
      // If the add-friend drawer is open with a query, refresh its results
      // now that the directory has (new) data.
      if (addFriendSearch?.value.trim()) void renderAddFriendResults();

    },
    (error) => {
      console.error("Usernames listener error:", error);
      userList.innerHTML = `
        <div class="empty">
          Could not load users:
          ${escapeHTML(error.message)}
        </div>
      `;
    }
  );

  clearTimeout(usersFallbackTimer);

}

/* Migration hook: lets the Supabase boot be inspected from the console while
   modules are ported one at a time. Remove when the port completes. */
if (typeof window !== "undefined") {
  window.__chatboxBoot = () => ({
    uid: currentUser ? currentUser.uid : null,
    users: usersCache.length,
    friends: friendIds.size,
    groups: typeof myGroups !== "undefined" && myGroups ? myGroups.length : null,
    requests: typeof incomingRequests !== "undefined" && incomingRequests ? incomingRequests.length : null,
  });
}

/* =========================================================
   RENDER USERS
   ========================================================= */

/* Debounced sidebar search — typing fires at most one render per 140ms. */
let userListDebounceTimer = null;
function debounceRenderUserList() {
  clearTimeout(userListDebounceTimer);
  userListDebounceTimer = setTimeout(renderUsers, 140);
}

/* Live role watch: the badge states stay correct the moment an owner
   promotes/demotes someone — no reload needed. Refresh the caches, then
   re-render whatever surfaces are visible. */
let unsubscribeRoleWatch = null;
function startRoleWatch() {
  if (!currentUser || unsubscribeRoleWatch) return;
  try {
    unsubscribeRoleWatch = onSnapshot(
      query(collection(db, "publicProfiles"), where("role", "in", ["owner", "admin"])),
      (snap) => {
        const changed = new Map();
        snap.docChanges().forEach((change) => {
          const uid = change.doc.id;
          // 'removed' means the doc left the role query — demoted to member.
          const role = change.type === "removed" ? "" : normalizeRole(change.doc.data()?.role);
          roleCache.set(uid, role);
          changed.set(uid, role);
        });
        roleCacheVersion++;
        // Repaint the open chat header / user panel at once: a badge must
        // never keep saying ADMIN after the owner demoted that account.
        if (selectedUser && changed.has(selectedUser.uid)) {
          applyRoleBadge(chatRoleBadge, changed.get(selectedUser.uid));
        }
        if (userPanelTarget && changed.has(userPanelTarget.uid)) {
          applyRoleBadge(upRoleBadge, changed.get(userPanelTarget.uid));
        }
        // Re-render visible badge surfaces with fresh data.
        renderUsers();
        if (typeof refreshPresenceListeners === "function") refreshPresenceListeners();
        // Admin nav reflects MY current role instantly (demotion hides it).
        if (currentUser) {
          isAdmin = isConfiguredAdmin(currentUser.uid);
          adminNavBtn?.classList.toggle("hidden", !isAdmin);
        }
      },
      (error) => console.warn("Role watch unavailable:", error?.message || error)
    );
  } catch (_) { /* non-fatal */ }
}

// Presence/unread changes arrive in bursts; coalesce them into one paint.
let userListRenderQueued = false;
let lastUserListSignature = "";
function scheduleUserListRender() {
  if (userListRenderQueued) return;
  userListRenderQueued = true;
  requestAnimationFrame(() => {
    userListRenderQueued = false;
    renderUsers();
  });
}

async function renderUsers() {

  const renderVersion = ++userListRenderVersion;

  updateOnlineCounter();


  const term =
    searchUsers.value
      .trim()
      .toLowerCase();


  // USERNAME-ONLY search & display — emails are never matched or shown.
  const matchingUsers =
    usersCache.filter(
      (user) => {
        const username = String(user.username || "").replace(/^@+/, "").toLowerCase();
        const termBare = term.replace(/^@+/, "");
        return username.includes(termBare);
      }
    );

  const filtered = matchingUsers.filter((user) => friendIds.has(user.uid));

  if (renderVersion !== userListRenderVersion) return;

  // Rebuilding identical rows re-created every avatar and made the sidebar
  // (and with it the whole page) flicker on presence/unread churn.
  const signature = filtered
    .map((user) => `${user.uid}|${user.name || ""}|${user.username || ""}|${presenceCache.get(user.uid) === true ? 1 : 0}|${user.unreadCount || 0}`)
    .join(",") + `#${term}#${selectedUser ? selectedUser.uid : ""}#${activeGroupId || ""}`;
  if (signature === lastUserListSignature) {
    if (typeof renderSidebarGroups === "function") renderSidebarGroups();
    return;
  }
  lastUserListSignature = signature;


  if (!filtered.length) {

    userList.innerHTML =
      `
      <div class="empty empty-friends">
        <strong>No friends yet</strong>
        <p>Connect with someone to start chatting.</p>
        <button type="button" class="empty-action-btn" id="emptyAddFriendBtn">+ Add friend</button>
      </div>
      `;
    document.getElementById("emptyAddFriendBtn")?.addEventListener("click", () => {
      toggleAddFriend(true);
    });
    if (typeof renderSidebarGroups === "function") renderSidebarGroups();
    return;

  }


  userList.innerHTML = "";


  filtered.forEach(
    (user) => {


      const item =
        document.createElement("div");


      item.className = "user";


      /*
       Highlight selected user
      */

      if (
        selectedUser &&
        selectedUser.uid === user.uid
      ) {

        item.classList.add("active");

      }


      const uname = String(user.username || "").replace(/^@+/, "").trim();
      // Display name on top, @username underneath.
      const label = String(user.name || "").trim() || (uname ? `@${uname}` : "User");
      const sub = uname ? `@${uname}` : "";

      const initial =
        firstLetter(uname || label);


      item.innerHTML =
        `

        <div class="avatar" data-photo-uid="${escapeHTML(user.uid)}">
          ${escapeHTML(initial)}
        </div>

        <div class="user-info">

          <strong>
            ${escapeHTML(label)}
          </strong>

          <small class="user-username-line">${sub ? `<span class="user-sub">${escapeHTML(sub)}</span> <span class="role-slot" data-role-uid="${escapeHTML(user.uid)}"></span>` : `<span class="role-slot" data-role-uid="${escapeHTML(user.uid)}"></span>`}</small>

          <small>
            ${presenceCache.get(user.uid) === true
              ? (presenceDetails.get(user.uid)?.idle === true ? "Idle" : "Online")
              : lastSeenText(presenceDetails.get(user.uid)?.lastSeen)}
          </small>

        </div>

        ${
          presenceCache.get(user.uid) === true
            ? `<span class="online-dot${presenceDetails.get(user.uid)?.idle === true ? " idle" : ""}"></span>`
            : ""
        }

        ${(user.unreadCount || 0) > 0
          ? `<span class="unread-badge">${Math.min(user.unreadCount, 99)}</span>`
          : ""}

        `;


      item.addEventListener(
        "click",
        () => {

          selectUser(user);

        }
      );


      userList.appendChild(item);

    }
  );

  hydrateRoleBadges(userList);
  hydrateAvatars(userList);
  if (typeof renderSidebarGroups === "function") renderSidebarGroups();
  // Photo hydration for sidebar avatars (lazy, cached — one mirror read per uid).
  usersCache.forEach((user) => {
    if (photoCache.has(user.uid)) return;
    void lookupPhoto(user.uid).then((url) => {
      if (!url) return;
      const node = userList.querySelector(`.avatar[data-photo-uid="${CSS.escape(user.uid)}"]`);
      if (node) hydrateAvatars(userList);
    });
  });

}


/* =========================================================
   SEARCH
   ========================================================= */

searchUsers?.addEventListener(
  "input",
  debounceRenderUserList
);

emojiBtn?.addEventListener("click", () => {
  emojiPicker?.classList.toggle("hidden");
});

emojiPicker?.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button || !messageInput) return;
  messageInput.value += button.textContent;
  messageInput.focus();
  emojiPicker.classList.add("hidden");
});

const sendBtnEl = document.querySelector(".message-form .send-btn");

function syncSendState() {
  if (!sendBtnEl || !messageInput) return;
  sendBtnEl.disabled = !String(messageInput.value || "").trim();
}

function autosizeComposer() {
  if (!messageInput) return;
  messageInput.style.height = "auto";
  const line = parseFloat(getComputedStyle(messageInput).lineHeight) || 21;
  messageInput.style.height = Math.min(messageInput.scrollHeight, line * 5 + 22) + "px";
  messageInput.style.overflowY = messageInput.scrollHeight > line * 5 + 22 ? "auto" : "hidden";
}

/* One typing write per 2.5 s per conversation is enough: peers only need a
   fresh `at` (they ignore rows older than TYPING_TTL_MS), and writing on
   every keystroke fired a realtime event per key. The first keystroke of a
   new conversation always writes. */
let dmTypingAt = 0;
let dmTypingChatId = "";
function markDmTyping() {
  const chatKey = selectedUser?.uid || "";
  const now = Date.now();
  if (chatKey === dmTypingChatId && now - dmTypingAt < 2500) return;
  dmTypingChatId = chatKey;
  dmTypingAt = now;
  setTyping(true);
}

messageInput?.addEventListener("input", () => {
  autosizeComposer();
  syncSendState();
  if (!activeGroupId) markDmTyping();
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => { dmTypingAt = 0; setTyping(false); }, 1500);
});

messageInput?.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.shiftKey) return;
  // Don't hijack Enter while an IME composition (e.g. Urdu/Hindi/Chinese) is open.
  if (event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  if (event.repeat) return;
  if (String(messageInput.value || "").trim()) messageForm?.requestSubmit();
});

autosizeComposer();
syncSendState();


// Scroll-to-latest button (premium UX): appears when user scrolls up in a conversation
(function initScrollToLatest(){
  if (!messagesEl || !isChatPage) return;
  const btn = document.createElement('button');
  btn.id = 'scrollToLatestBtn';
  btn.type = 'button';
  btn.className = 'scroll-to-latest hidden';
  btn.setAttribute('aria-label','Jump to latest messages');
  btn.title = 'Jump to latest';
  btn.textContent = '↓ Latest';
  (messagesEl.parentElement || document.body).appendChild(btn);
  const atBottom = () => (messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight) < 140;
  const sync = () => btn.classList.toggle('hidden', atBottom() || !messagesEl.childElementCount);
  messagesEl.addEventListener('scroll', sync, { passive: true });
  btn.addEventListener('click', () => { messagesEl.scrollTo({ top: messagesEl.scrollHeight, behavior: 'smooth' }); });
  const mo = new MutationObserver(sync);
  mo.observe(messagesEl, { childList: true });
})();


// ===== Enhanced message interaction helpers (restored) =====
let pendingEdit = null; // { id, original }
let msgSelectMode = false;
const selectedMsgIds = new Set();
const localHiddenKey = () => currentUser ? "chatbox:hiddenMsgs:" + currentUser.uid : "chatbox:hiddenMsgs:anon";
const localSavedKey = () => currentUser ? "chatbox:savedMsgs:" + currentUser.uid : "chatbox:savedMsgs:anon";
function loadLocalSet(keyFn){ try { return new Set(JSON.parse(localStorage.getItem(keyFn())||"[]")); } catch { return new Set(); } }
function saveLocalSet(keyFn,set){ try { localStorage.setItem(keyFn(), JSON.stringify([...set])); } catch {} }
function closeAllMsgOverlays(){
  try { closeReactionPicker(); } catch {}
  try { closeMessageMenu(); } catch {}
  document.querySelectorAll('.msg-toolbar .more-menu,.msg-toolbar.mobile-sheet-open').forEach(el=>el.remove());
  document.querySelectorAll('.message.toolbar-open').forEach(el=>el.classList.remove('toolbar-open'));
}
function findMsgEl(id){ return messagesEl?.querySelector(`[data-message-id="${CSS.escape(String(id))}"]`) || null; }
function firstUrl(text){ const m=String(text||'').match(/https?:\/\/[^\s)]+/i); return m?m[0]:''; }
function ensureSelectBar(){
  let bar=document.getElementById('msgSelectBar');
  if(bar) return bar;
  bar=document.createElement('div'); bar.id='msgSelectBar'; bar.className='msg-select-bar hidden';
  bar.innerHTML='<span id="msgSelectCount">0 selected</span><div class="msg-select-actions"><button type="button" class="cb-btn" id="msgSelectCancel" class="cb-btn msg-select-btn">Cancel</button><button type="button" class="cb-btn" id="msgSelectCopy" class="cb-btn msg-select-btn">Copy</button><button type="button" class="cb-btn" id="msgSelectDelete" class="cb-btn msg-select-btn danger">Delete mine</button></div>';
  document.body.appendChild(bar);
  bar.querySelector('#msgSelectCancel')?.addEventListener('click', ()=>setSelectMode(false));
  bar.querySelector('#msgSelectCopy')?.addEventListener('click', async ()=>{
    const texts=[...selectedMsgIds].map(id=>findMsgEl(id)?.dataset?.messageText||'').filter(Boolean);
    if(!texts.length) return showAppToast('No text selected.','info');
    try{ await navigator.clipboard.writeText(texts.join('\n\n')); showAppToast('Copied selected messages.','success'); }catch{ showAppToast('Copy failed.','error'); }
  });
  bar.querySelector('#msgSelectDelete')?.addEventListener('click', async ()=>{
    if(!currentUser||!selectedUser) return;
    if(!window.confirm('Delete selected messages you sent?')) return;
    const chatId=conversationId(currentUser.uid, selectedUser.uid);
    for(const id of [...selectedMsgIds]){
      const el=findMsgEl(id); if(!el || el.dataset.senderId!==currentUser.uid) continue;
      try{ await deleteDoc(doc(db,'chats',chatId,'messages',id)); }catch{}
    }
    setSelectMode(false); showAppToast('Selected messages processed.','success');
  });
  return bar;
}
function setSelectMode(on){
  msgSelectMode=!!on; selectedMsgIds.clear();
  document.body.classList.toggle('msg-select-mode', msgSelectMode);
  ensureSelectBar().classList.toggle('hidden', !msgSelectMode);
  const c=document.getElementById('msgSelectCount'); if(c) c.textContent='0 selected';
  document.querySelectorAll('.msg-select-box input').forEach(i=>{i.checked=false;});
}
function updateSelectBar(){ const c=document.getElementById('msgSelectCount'); if(c) c.textContent=`${selectedMsgIds.size} selected`; }
function openEmojiPicker(onPick, title='Pick emoji'){
  closeAllMsgOverlays();
  const emojis=['👍','❤️','😂','😮','😢','🙏','🔥','🎉','👏','😍','🤔','😡','💯','✅','👀','💔','🤝','😎','🥳','🙌','✨','😅','😭','😘','🤷','😴','💀','🫡','🤗','😬','🫶','⭐','💪','🙈','🎯'];
  const overlay=document.createElement('div'); overlay.className='cb-modal-overlay';
  overlay.innerHTML=`<div class="cb-modal" role="dialog" aria-modal="true" aria-label="${escapeHTML(title)}"><h3>${escapeHTML(title)}</h3><input class="cb-input" id="emojiSearch" placeholder="Search (heart, laugh, fire, sad...)" aria-label="Search emojis"><div class="cb-emoji-grid" id="emojiGrid"></div><div class="row"><button type="button" class="btn" id="emojiClose">Close</button></div></div>`;
  document.body.appendChild(overlay);
  const grid=overlay.querySelector('#emojiGrid');
  const render=(q='')=>{
    const qq=String(q||'').toLowerCase().trim();
    const map={heart:'❤️💔',love:'❤️😍😘🫶',laugh:'😂😅',fire:'🔥',sad:'😢😭',angry:'😡',wow:'😮👀',ok:'👍✅👏💯',pray:'🙏🙌',party:'🎉🥳',cool:'😎💪'};
    const list=emojis.filter(e=>!qq || Object.entries(map).some(([k,v])=>k.includes(qq)&&v.includes(e)) || e.includes(q));
    grid.innerHTML=list.map(e=>`<button type="button" data-e="${e}" aria-label="Emoji ${e}">${e}</button>`).join('');
    grid.querySelectorAll('button').forEach(b=>b.addEventListener('click',()=>{ try{onPick(b.dataset.e);}finally{overlay.remove();}}));
  };
  render();
  overlay.querySelector('#emojiSearch')?.addEventListener('input', e=>render(e.target.value));
  overlay.querySelector('#emojiClose')?.addEventListener('click', ()=>overlay.remove());
  overlay.addEventListener('click', e=>{ if(e.target===overlay) overlay.remove(); });
  document.addEventListener('keydown', function esc(ev){ if(ev.key==='Escape'){ overlay.remove(); document.removeEventListener('keydown',esc);} });
}
function openForwardPicker(messageText){
  closeAllMsgOverlays();
  const friends=(usersCache||[]).filter(u=>u.uid && u.uid!==currentUser?.uid);
  const overlay=document.createElement('div'); overlay.className='cb-modal-overlay';
  overlay.innerHTML=`<div class="cb-modal" role="dialog" aria-modal="true" aria-label="Forward message"><h3>Forward to</h3><input class="cb-input" id="fwdSearch" placeholder="Search contacts" aria-label="Search contacts"><div class="cb-list" id="fwdList"></div><div class="row"><button type="button" class="btn" id="fwdClose">Cancel</button></div></div>`;
  document.body.appendChild(overlay);
  const list=overlay.querySelector('#fwdList');
  const draw=(q='')=>{ const qq=q.toLowerCase(); const f=friends.filter(u=>!qq||String(u.name||u.username||'').toLowerCase().includes(qq)); list.innerHTML=f.slice(0,80).map(u=>`<button type="button" data-uid="${escapeHTML(u.uid)}">${escapeHTML(u.name||u.username||'User')} <small class="fwd-username">${u.username?'@'+escapeHTML(u.username):''}</small></button>`).join('')||'<p class="fwd-empty">No contacts found.</p>'; list.querySelectorAll('[data-uid]').forEach(btn=>btn.addEventListener('click', async ()=>{ const target=friends.find(x=>x.uid===btn.dataset.uid); if(!target||!currentUser) return; try{ await addDoc(collection(db,'chats',conversationId(currentUser.uid,target.uid),'messages'),{ senderId: currentUser.uid, receiverId: target.uid, type:'text', text: sanitizeMessage('[Forwarded] ' + String(messageText||'')), status:'sent', createdAt: serverTimestamp() }); showAppToast('Message forwarded.','success'); overlay.remove(); }catch(err){ showAppToast('Forward failed: '+(err?.message||err),'error'); } })); };
  draw(); overlay.querySelector('#fwdSearch')?.addEventListener('input',e=>draw(e.target.value));
  overlay.querySelector('#fwdClose')?.addEventListener('click', ()=>overlay.remove());
  overlay.addEventListener('click', e=>{ if(e.target===overlay) overlay.remove(); });
}
function startEditMessage(messageId, text){
  pendingEdit={ id: String(messageId||''), original: String(text||'') };
  pendingReply=null;
  renderComposerChip({ kind:'edit', text: pendingEdit.original });
  if(messageInput){ messageInput.value=pendingEdit.original; messageInput.focus(); messageInput.setSelectionRange(messageInput.value.length,messageInput.value.length); }
}
function renderComposerChip(chip){
  let bar=document.getElementById('replyBar');
  if(!chip){ pendingReply=null; pendingEdit=null; bar?.remove(); return; }
  if(!bar){ bar=document.createElement('div'); bar.id='replyBar'; messageForm?.parentElement?.insertBefore(bar,messageForm); }
  bar.className='composer-chip';
  const label = chip.kind==='edit' ? '✏️ Editing message' : ('↩ Replying to ' + (chip.title||'message'));
  bar.innerHTML = `<div class="composer-chip-body"><strong>${escapeHTML(label)}</strong><div class="composer-chip-text">${escapeHTML(String(chip.text||'').slice(0,140))}</div></div><button type="button" id="replyCancelBtn" aria-label="Cancel">×</button>`;
  document.getElementById('replyCancelBtn')?.addEventListener('click', ()=>renderComposerChip(null));
}
// Long-press touch -> bottom sheet toolbar
let msgLongPressTimer=null;
messagesEl?.addEventListener('pointerdown', (e)=>{
  if (e.pointerType==='mouse') return;
  const msg=e.target.closest('.message'); if(!msg||e.target.closest('button,a,input,label')) return;
  clearTimeout(msgLongPressTimer);
  msgLongPressTimer=setTimeout(()=>{ document.querySelectorAll('.msg-toolbar').forEach(t=>t.classList.remove('mobile-sheet-open')); msg.querySelector('.msg-toolbar')?.classList.add('mobile-sheet-open'); }, 500);
}, {passive:true});
['pointerup','pointercancel','pointermove','scroll'].forEach(ev=>messagesEl?.addEventListener(ev, ()=>clearTimeout(msgLongPressTimer), {passive:true}));
// Right-click context menu -> open more menu
messagesEl?.addEventListener('contextmenu', (e)=>{
  const msg=e.target.closest('.message'); if(!msg) return;
  e.preventDefault();
  const btn=msg.querySelector('[data-message-action="more-menu"]'); if(btn) btn.click();
});
// Keyboard shortcuts when a message/toolbar is focused
document.addEventListener('keydown', (e)=>{
  if (e.target && ['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName) && e.key!=='Escape') return;
  const focused=document.activeElement?.closest?.('.message') || document.querySelector('.message.toolbar-open');
  if(!focused || !selectedUser || !currentUser) return;
  const mid=focused.dataset.messageId, text=focused.dataset.messageText||'', isOwn=focused.dataset.senderId===currentUser.uid;
  const k=e.key.toLowerCase();
  if(k==='r'){ e.preventDefault(); startReply(mid,text); messageInput?.focus(); }
  else if(k==='e' && !e.metaKey && !e.ctrlKey){ e.preventDefault(); openEmojiPicker((em)=>{ const r=JSON.parse(focused.dataset.reactions||'{}'); r[currentUser.uid]=em; updateDoc(doc(db,'chats',conversationId(currentUser.uid,selectedUser.uid),'messages',mid),{reactions:r}).catch(()=>{}); }); }
  else if(k==='c' && !e.metaKey && !e.ctrlKey){ e.preventDefault(); navigator.clipboard?.writeText(text).then(()=>showAppToast('Copied','success')).catch(()=>{}); }
  else if(k==='f' && !e.metaKey && !e.ctrlKey){ e.preventDefault(); openForwardPicker(text); }
  else if((k==='delete' || k==='backspace') && isOwn && !e.metaKey && !e.ctrlKey){ e.preventDefault(); focused.querySelector('[data-message-action="delete"]')?.click() || (async()=>{ if(window.confirm('Delete this message?')) try{await deleteDoc(doc(db,'chats',conversationId(currentUser.uid,selectedUser.uid),'messages',mid));}catch{}})(); }
});
// Global close (Escape/click outside/scroll) - keep single
document.addEventListener('keydown', (event)=>{ if(event.key==='Escape'){ try{ renderComposerChip(null); }catch{} closeAllMsgOverlays(); } }, true);
document.addEventListener('click', (event)=>{ if(!event.target.closest('.msg-toolbar,.cb-modal-overlay,.reaction-quickbar,.message-more-menu')) closeAllMsgOverlays(); }, true);
messagesEl?.addEventListener('scroll', ()=>closeAllMsgOverlays(), {passive:true});

messagesEl?.addEventListener("click", async (event) => {
  // select mode checkbox
  const sel = event.target.closest('[data-select-msg]');
  if (sel) {
    const id = sel.dataset.selectMsg;
    if (sel.checked) selectedMsgIds.add(id); else selectedMsgIds.delete(id);
    updateSelectBar();
    return;
  }
  if (msgSelectMode) {
    const m = event.target.closest('[data-message-id]');
    if (m) {
      const id = m.dataset.messageId; const box = m.querySelector('[data-select-msg]');
      if (selectedMsgIds.has(id)) { selectedMsgIds.delete(id); if(box) box.checked=false; } else { selectedMsgIds.add(id); if(box) box.checked=true; }
      updateSelectBar();
    }
    return;
  }

  const action = event.target.closest("[data-message-action]");
  if (!action) { /* close overflow menus if clicking elsewhere in messages */ return; }
  const message = action.closest("[data-message-id]");
  if (!message || !currentUser || !selectedUser) return;
  const act = action.dataset.messageAction;
  const mid = message.dataset.messageId;
  const text = String(message.dataset.messageText || "");
  const isOwn = message.dataset.senderId === currentUser.uid;
  const chatId = conversationId(currentUser.uid, selectedUser.uid);
  const messageRef = doc(db, "chats", chatId, "messages", mid);

  async function setReaction(emoji) {
    const reactions = JSON.parse(message.dataset.reactions || "{}");
    if (!emoji || reactions[currentUser.uid] === emoji) delete reactions[currentUser.uid];
    else reactions[currentUser.uid] = emoji;
    await updateDoc(messageRef, { reactions });
  }

  try {
    if (act === "react-set") { closeAllMsgOverlays(); await setReaction(action.dataset.emoji); return; }
    if (act === "react-toggle") {
      const reactions = JSON.parse(message.dataset.reactions || "{}");
      if (reactions[currentUser.uid]) await setReaction(reactions[currentUser.uid]); // toggle off
      else openEmojiPicker((e)=>setReaction(e), 'React');
      return;
    }
    if (act === "emoji-picker") { openEmojiPicker((e)=>setReaction(e), 'More reactions'); return; }
    if (act === "reply") { closeAllMsgOverlays(); startReply(mid, text); messageInput?.focus(); return; }
    if (act === "edit") {
      closeAllMsgOverlays();
      if (!isOwn) return showAppToast('You can only edit your own messages.', 'info');
      startEditMessage(mid, text);
      return;
    }
    if (act === "copy") { closeAllMsgOverlays(); try { await navigator.clipboard.writeText(text); showAppToast('Copied', 'success'); } catch { showAppToast('Copy failed', 'error'); } return; }
    if (act === "pin") {
      closeAllMsgOverlays();
      const pinned = message.dataset.pinned === "1";
      await updateDoc(messageRef, { pinned: !pinned, pinnedBy: currentUser.uid });
      showAppToast(pinned ? "Message unpinned." : "Message pinned.", "success");
      return;
    }
    if (act === "delete") {
      closeAllMsgOverlays();
      if (!isOwn) {
        const hidden = loadLocalSet(localHiddenKey); hidden.add(mid); saveLocalSet(localHiddenKey, hidden);
        message.classList.add('message-local-hidden');
        showAppToast('Removed from your view.', 'success');
        return;
      }
      // 5s undo: hide locally, delay actual delete
      const original = message.innerHTML;
      message.classList.add('message-local-hidden');
      message.querySelector('p') && (message.querySelector('p').innerHTML = '<em>You deleted this message</em>');
      let undone = false;
      showAppToast('Message deleted. Undo within 5 seconds (tap this toast is not available; use prompt).', 'info');
      // simple undo via confirm window is awkward; implement a timed undo button toast alternative
      const undoWrap = document.createElement('div');
      undoWrap.style.cssText='position:fixed;right:20px;bottom:70px;z-index:5001;background:#111827;color:#fff;padding:10px 12px;border-radius:12px;box-shadow:0 12px 30px rgba(0,0,0,.2);display:flex;gap:10px;align-items:center';
      undoWrap.innerHTML='<span>Message deleted</span><button type="button" class="undo-toast-btn">Undo</button>';
      document.body.appendChild(undoWrap);
      undoWrap.querySelector('button').onclick=()=>{ undone=true; message.innerHTML=original; message.classList.remove('message-local-hidden'); undoWrap.remove(); };
      setTimeout(async ()=>{ undoWrap.remove(); if(undone) return; try{ await deleteDoc(messageRef); }catch(e){ message.innerHTML=original; message.classList.remove('message-local-hidden'); showAppToast('Delete failed: '+(e?.message||e),'error'); } }, 5000);
      return;
    }
    if (act === "more" || act === "more-menu") {
      closeReactionPicker();
      document.querySelectorAll('.msg-toolbar .more-menu').forEach(n=>n.remove());
      const toolbar = action.closest('.msg-toolbar') || action.closest('.message');
      const hasUrl = message.dataset.hasUrl === "1";
      const status = message.dataset.status || 'sent';
      const canUnsend = isOwn && status !== 'seen';
      const pinned = message.dataset.pinned === "1";
      const menu = document.createElement('div'); menu.className='more-menu'; menu.setAttribute('role','menu');
      const items = [
        {a:'reply', l:'Reply'},
        ...(isOwn ? [{a:'edit', l:'Edit'}] : []),
        {a:'copy', l:'Copy text'},
        {a:'copy-link', l:'Copy link', d:!hasUrl},
        {a:'forward', l:'Forward'},
        {a:'pin', l: pinned ? 'Unpin' : 'Pin'},
        {a:'translate', l:'Translate'},
        ...(isOwn ? [{a:'unsend', l:'Unsend', d:!canUnsend}] : []),
        ...(isOwn ? [{a:'delete', l:'Delete', danger:true}] : []),
        ...(!isOwn ? [{a:'remove-local', l:'Remove (from your view)'}] : []),
        {a:'select-mode', l:'Select more'},
        ...(!isOwn ? [{a:'report', l:'Report'}] : []),
        ...(!isOwn ? [{a:'block', l:'Block', danger:true}] : []),
        {a:'save', l:'Save'},
        {a:'mark-unread', l:'Mark as unread'},
      ];
      menu.innerHTML = items.map(it=>`<button type="button" role="menuitem" data-message-action="${it.a}" ${it.d?'disabled':''} class="${it.danger?'danger':''}">${it.l}</button>`).join('');
      toolbar.appendChild(menu);
      return;
    }

    // overflow menu actions
    if (act === 'copy-link') { closeAllMsgOverlays(); const u=firstUrl(text); if(!u) return showAppToast('No link found.','info'); try{ await navigator.clipboard.writeText(u); showAppToast('Link copied','success'); }catch{ showAppToast('Copy failed','error'); } return; }
    if (act === 'forward') { closeAllMsgOverlays(); openForwardPicker(text); return; }
    if (act === 'translate') {
      closeAllMsgOverlays();
      // No configured translation backend/API key in this app.
      showAppToast('Translate is not configured yet (needs a translation API/service).', 'info');
      return;
    }
    if (act === 'unsend') {
      closeAllMsgOverlays();
      if (!isOwn) return;
      if (message.dataset.status === 'seen') return showAppToast('Cannot unsend: message already seen.', 'info');
      if (!window.confirm('Unsend this message for everyone?')) return;
      await deleteDoc(messageRef);
      showAppToast('Message unsent.', 'success');
      return;
    }
    if (act === 'remove-local') {
      closeAllMsgOverlays();
      const set = loadLocalSet(localHiddenKey); set.add(mid); saveLocalSet(localHiddenKey,set);
      message.classList.add('message-local-hidden'); message.querySelector('p') && (message.querySelector('p').innerHTML='<em>Removed from your view</em>');
      showAppToast('Removed from your view.', 'success');
      return;
    }
    if (act === 'save') {
      closeAllMsgOverlays();
      const list = JSON.parse(localStorage.getItem(localSavedKey())||'[]');
      list.unshift({ id: mid, text, chatWith: selectedUser?.uid||'', savedAt: Date.now() });
      localStorage.setItem(localSavedKey(), JSON.stringify(list.slice(0,200)));
      showAppToast('Saved to your local collection.', 'success');
      return;
    }
    if (act === 'mark-unread') {
      closeAllMsgOverlays();
      if (!selectedUser || !currentUser) return;
      try {
        {
          const uref = doc(db,'users',currentUser.uid,'unread',selectedUser.uid);
          const us = await getDoc(uref).catch(()=>null);
          const n = (us?.exists() ? (Number(us.data()?.count)||0) : 0) + 1;
          await setDoc(uref, { count: n, updatedAt: serverTimestamp() }, { merge: true });
        }
      } catch {}
      showAppToast('Conversation marked as unread.', 'success');
      closeMobileChat && closeMobileChat();
      return;
    }
    if (act === 'select-mode') { closeAllMsgOverlays(); setSelectMode(true); return; }
    if (act === 'report') { closeAllMsgOverlays(); if (selectedUser) openReportModal(selectedUser); return; }
    if (act === 'block') {
      closeAllMsgOverlays();
      if (!selectedUser || !currentUser) return;
      if (!window.confirm('Block this user? They will not be able to message you normally.')) return;
      await setDoc(doc(db,'settings',currentUser.uid,'contacts',selectedUser.uid), { blocked:true }, { merge:true }).catch(()=>{});
      showAppToast('User blocked.', 'success');
      return;
    }

    if (act === "react") {
      const emoji = action.dataset.emoji;
      // No emoji means "open the quick bar", not "react with undefined".
      if (!emoji) { openReactionPicker(action, mid); return; }
      await setReaction(emoji);
      closeReactionPicker();
      return;
    }
  } catch (error) {
    console.error(error);
    showAppToast('Action failed: ' + (error?.message || error), 'error');
  }
});

/* ── Reaction picker (WhatsApp quick bar) ───────────────────
   Floating ❤ 😂 😮 😢 😠 👍 strip anchored to the bubble.
------------------------------------------------------------- */
const QUICK_REACTIONS = ["❤️", "😂", "😮", "😢", "😠", "👍"];
let openPickerEl = null;

/* This used to be referenced by closeAllMsgOverlays() and by the picker's own
   outside-click listener, but never defined — every close threw and the bar
   could only be removed by re-rendering the thread. */
function closeReactionPicker(event) {
  if (event && event.target && openPickerEl && openPickerEl.contains(event.target)) return;
  openPickerEl?.remove();
  openPickerEl = null;
  document.removeEventListener("click", closeReactionPicker, true);
}

function openReactionPicker(anchorBtn, messageId) {
  closeReactionPicker();
  const bubble = messagesEl?.querySelector(`[data-message-id="${CSS.escape(messageId)}"]`)
    || anchorBtn.closest("[data-message-id]")
    || anchorBtn;
  const picker = document.createElement("div");
  picker.className = "reaction-quickbar";
  picker.setAttribute("role", "menu");
  picker.innerHTML = QUICK_REACTIONS.map((e) =>
    `<button type="button" data-message-action="react" data-emoji="${e}" title="React ${e}" aria-label="React with ${e}">${e}</button>`
  ).join("") + `<button type="button" class="quickbar-more" data-message-action="emoji-picker" title="More reactions" aria-label="More reactions">＋</button>`;
  bubble.appendChild(picker);
  /* The bar is a child of the bubble, so its offsets must be resolved against
     the bubble — the old code used the message list's rect, which pushed the
     bar hundreds of pixels away (usually off-screen). */
  const hostRect = messagesEl.getBoundingClientRect();
  const bubbleRect = bubble.getBoundingClientRect();
  /* Measured, not assumed: a fixed -46px left the bar's lower edge overlapping
     the bubble once the emoji buttons styled themselves taller. */
  const pickerHeight = picker.offsetHeight || 46;
  const roomAbove = bubbleRect.top - hostRect.top > pickerHeight + 10;
  picker.style.top = roomAbove ? `${-(pickerHeight + 6)}px` : `${bubble.offsetHeight + 6}px`;
  const isSent = bubble.classList.contains("sent");
  picker.style.left = isSent ? "auto" : "-8px";
  picker.style.right = isSent ? "-8px" : "auto";
  openPickerEl = picker;
  setTimeout(() => document.addEventListener("click", closeReactionPicker, true), 0);
}

let openMsgMenuEl = null;
function closeMessageMenu() {
  openMsgMenuEl?.remove();
  openMsgMenuEl = null;
  document.removeEventListener("click", closeMessageMenu, true);
}
function openMessageMenu(anchorBtn, message) {
  closeReactionPicker();
  closeMessageMenu();
  const canDelete = anchorBtn.dataset.canDelete === "1";
  const pinned = anchorBtn.dataset.pinned === "1" || message?.dataset?.pinned === "1";
  const menu = document.createElement("div");
  menu.className = "message-more-menu";
  menu.setAttribute("role", "menu");
  menu.innerHTML =
    `<button type="button" data-message-action="pin">${pinned ? "Unpin message" : "Pin message"}</button>` +
    (canDelete ? `<button type="button" data-message-action="delete" class="danger">Delete message</button>` : "");
  (message || messagesEl)?.appendChild(menu);
  const rect = (message || anchorBtn).getBoundingClientRect();
  const host = messagesEl.getBoundingClientRect();
  menu.style.top = `${Math.max(4, rect.top - host.top + 28)}px`;
  const isSent = message?.classList.contains("sent");
  menu.style.left = isSent ? `${Math.max(4, rect.right - host.left - 170)}px` : `${Math.min(host.width - 174, Math.max(4, rect.left - host.left))}px`;
  openMsgMenuEl = menu;
  setTimeout(() => document.addEventListener("click", closeMessageMenu, true), 0);
}


/* ── Reply-to state ───────────────────────────────────────── */
let pendingReply = null; // { id, text, name }

function startReply(messageId, text) {
  if (!selectedUser) return;
  pendingEdit = null;
  pendingReply = { id: messageId || "", text: String(text || ""), name: resolveUserDisplayName(selectedUser) };
  renderComposerChip({ kind:'reply', title: pendingReply.name, text: pendingReply.text });
}
function renderReplyBar(reply) {
  if (!reply) return renderComposerChip(null);
  renderComposerChip({ kind:'reply', title: reply.name, text: reply.text });
}

// File and voice messages are intentionally disabled in the no-Storage build.
// Text chat, reactions, typing, presence, notifications and admin features remain available.

/* =========================================================
   CONVERSATION SEARCH (client-side over the rendered messages)
   The messages are already in the DOM, so searching costs no reads.
   ========================================================= */

let chatSearchMatches = [];
let chatSearchIndex = -1;
let chatSearchTimer = null;
let chatSearchObserver = null;

function chatSearchParts() {
  return {
    bar: document.getElementById("chatSearchBar"),
    input: document.getElementById("chatSearchInput"),
    count: document.getElementById("chatSearchCount")
  };
}

function clearChatSearchMarks() {
  document
    .querySelectorAll("#messages .message.search-hit, #messages .message.search-current")
    .forEach((node) => node.classList.remove("search-hit", "search-current"));
  chatSearchMatches = [];
  chatSearchIndex = -1;
}

function paintChatSearchMatch() {
  const { count } = chatSearchParts();
  document
    .querySelectorAll("#messages .message.search-current")
    .forEach((node) => node.classList.remove("search-current"));
  if (!chatSearchMatches.length) {
    if (count) count.textContent = "No matches";
    return;
  }
  const node = chatSearchMatches[chatSearchIndex];
  if (node) {
    node.classList.add("search-current");
    node.scrollIntoView({ block: "center", behavior: "smooth" });
  }
  if (count) count.textContent = `${chatSearchIndex + 1}/${chatSearchMatches.length}`;
}

function runChatSearch() {
  const { input, count } = chatSearchParts();
  const term = String(input?.value || "").trim().toLowerCase();
  clearChatSearchMarks();
  if (!term) {
    if (count) count.textContent = "";
    return;
  }
  chatSearchMatches = Array.from(document.querySelectorAll("#messages .message"))
    .filter((node) => String(node.dataset.messageText || "").toLowerCase().includes(term));
  chatSearchMatches.forEach((node) => node.classList.add("search-hit"));
  if (!chatSearchMatches.length) {
    if (count) count.textContent = "No matches";
    return;
  }
  // Land on the newest match — that is nearly always the one being looked for.
  chatSearchIndex = chatSearchMatches.length - 1;
  paintChatSearchMatch();
}

/* A re-render (new message, reaction, delivery tick) rebuilds the bubbles, so
   the highlight has to be re-applied instead of silently disappearing. */
function watchChatSearchDom() {
  if (chatSearchObserver || typeof MutationObserver === "undefined") return;
  const container = document.getElementById("messages");
  if (!container) return;
  chatSearchObserver = new MutationObserver(() => {
    const { bar, input } = chatSearchParts();
    if (!bar || bar.classList.contains("hidden") || !String(input?.value || "").trim()) return;
    clearTimeout(chatSearchTimer);
    chatSearchTimer = setTimeout(runChatSearch, 120);
  });
  chatSearchObserver.observe(container, { childList: true });
}

function openChatSearch() {
  const { bar, input } = chatSearchParts();
  if (!bar) return;
  bar.classList.remove("hidden");
  watchChatSearchDom();
  input?.focus();
  input?.select();
  runChatSearch();
}

function closeChatSearch() {
  const { bar, input, count } = chatSearchParts();
  bar?.classList.add("hidden");
  if (input) input.value = "";
  if (count) count.textContent = "";
  clearTimeout(chatSearchTimer);
  clearChatSearchMarks();
}

function stepChatSearch(delta) {
  if (!chatSearchMatches.length) return;
  chatSearchIndex = (chatSearchIndex + delta + chatSearchMatches.length) % chatSearchMatches.length;
  paintChatSearchMatch();
}

document.getElementById("chatSearchBtn")?.addEventListener("click", () => {
  const { bar } = chatSearchParts();
  if (bar && !bar.classList.contains("hidden")) closeChatSearch();
  else openChatSearch();
});
document.getElementById("chatSearchInput")?.addEventListener("input", () => {
  clearTimeout(chatSearchTimer);
  chatSearchTimer = setTimeout(runChatSearch, 180);
});
document.getElementById("chatSearchInput")?.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    stepChatSearch(event.shiftKey ? -1 : 1);
  } else if (event.key === "Escape") {
    event.preventDefault();
    closeChatSearch();
  }
});
document.getElementById("chatSearchPrev")?.addEventListener("click", () => stepChatSearch(-1));
document.getElementById("chatSearchNext")?.addEventListener("click", () => stepChatSearch(1));
document.getElementById("chatSearchClose")?.addEventListener("click", closeChatSearch);

/* =========================================================
   REPORTS (privacy-safe: usernames only, no emails)
   ========================================================= */

let reportTarget = null;

function openReportModal(target) {
  if (!currentUser || !target || !reportModal) return;
  reportTarget = target;
  const uname = String(target.username || "").replace(/^@+/, "").trim();
  if (reportTargetLabel) reportTargetLabel.textContent = uname ? `@${uname}` : "this user";
  if (reportReasonInput) reportReasonInput.value = "";
  if (reportSubmitBtn) reportSubmitBtn.disabled = false;
  reportModal.classList.remove("hidden");
  document.body.classList.add("profile-overlay-open");
}

function closeReportModal() {
  reportModal?.classList.add("hidden");
  reportTarget = null;
  document.body.classList.remove("profile-overlay-open");
}

reportCloseBtn?.addEventListener("click", closeReportModal);
reportBackdrop?.addEventListener("click", closeReportModal);
reportCancelBtn?.addEventListener("click", closeReportModal);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && reportModal && !reportModal.classList.contains("hidden")) closeReportModal();
});
document.querySelectorAll(".report-quick-reasons button").forEach((button) => {
  button.addEventListener("click", () => {
    if (reportReasonInput) reportReasonInput.value = button.dataset.reason || button.textContent.trim();
  });
});

reportSubmitBtn?.addEventListener("click", async () => {
  if (!currentUser || !reportTarget || !reportSubmitBtn) return;
  const reason = (reportReasonInput?.value || "").trim().slice(0, 500);
  if (!reason) {
    showAppToast("Please write a short reason.", "error");
    return;
  }
  const uname = String(reportTarget.username || "").replace(/^@+/, "").trim();
  reportSubmitBtn.disabled = true;
  try {
    await addDoc(collection(db, "reports"), {
      reporterId: currentUser.uid,
      targetId: reportTarget.uid,
      reason,
      createdAt: serverTimestamp(),
      status: "open"
    });
    closeReportModal();
    showAppToast("Report submitted. Our team will review it.", "success");
  } catch (error) {
    console.error("Report error:", error);
    showAppToast(`Could not submit report: ${error.message}`, "error");
    reportSubmitBtn.disabled = false;
  }
});

// ⚑ button in chat header
reportUserBtn?.addEventListener("click", () => {
  if (selectedUser) openReportModal(selectedUser);
});

/* =========================================================
   PUBLIC PROFILE PREVIEW (no email shown)
   ========================================================= */

let publicProfileUser = null;
const ppAddFriendBtn = document.getElementById("ppAddFriendBtn");

/** Keep the profile's add-friend button in sync with the real request state. */
async function syncPublicProfileFriendButton(user) {
  if (!ppAddFriendBtn) return;
  if (!user || (currentUser && user.uid === currentUser.uid)) {
    ppAddFriendBtn.classList.add("hidden");
    return;
  }
  ppAddFriendBtn.classList.remove("hidden");
  ppAddFriendBtn.disabled = true;
  ppAddFriendBtn.textContent = "…";
  try {
    const state = await getRequestButtonState(user);
    ppAddFriendBtn.textContent = state.label;
    ppAddFriendBtn.disabled = state.disabled;
  } catch (_) {
    ppAddFriendBtn.textContent = "Add friend";
    ppAddFriendBtn.disabled = false;
  }
}

ppAddFriendBtn?.addEventListener("click", async () => {
  if (!publicProfileUser) return;
  const target = publicProfileUser;
  ppAddFriendBtn.disabled = true;
  try {
    await sendFriendRequestTo(target);
    showAppToast("Friend request sent", "success");
  } catch (error) {
    showAppToast(error.message || "Could not send request", "error");
  }
  void syncPublicProfileFriendButton(target);
});

async function openPublicProfile(user) {
  if (!user || !publicProfileModal) return;
  publicProfileUser = user;
  const uname = String(user.username || "").replace(/^@+/, "").trim();

  if (ppAvatar) ppAvatar.textContent = firstLetter(uname || "U");
  if (ppName) ppName.textContent = uname ? `@${uname}` : "ChatBox member";
  if (ppUsername) ppUsername.textContent = "ChatBox profile";

  const presence = presenceDetails.get(user.uid) || {};
  const online = presence.online === true || presenceCache.get(user.uid) === true;
  if (ppOnlinePill) {
    ppOnlinePill.textContent = online ? "● Online now" : "○ Offline";
    ppOnlinePill.style.background = online ? "#ecfdf5" : "#f1f5f9";
    ppOnlinePill.style.color = online ? "#047857" : "#64748b";
  }

  // Load the email-free public mirror (rules-safe for any signed-in user).
  let pub = {};
  try {
    const snap = await getDoc(doc(db, "publicProfiles", user.uid));
    if (snap.exists()) pub = snap.data() || {};
  } catch (_) {}

  if (ppName && pub.name) ppName.textContent = pub.name;
  if (ppAvatar) {
    const pubUrl = safePhotoURL(pub.photoURL || "");
    if (pubUrl) {
      ppAvatar.classList.add("has-photo");
      ppAvatar.innerHTML = `<img src="${escapeHTML(pubUrl)}" alt="" decoding="async"><span class="avatar-fallback">${escapeHTML(firstLetter(uname || "U"))}</span>`;
    } else {
      ppAvatar.classList.remove("has-photo");
      ppAvatar.textContent = firstLetter(uname || "U");
    }
  }
  if (ppUsername) ppUsername.textContent = uname ? `@${uname}` : "";
  if (ppBioSection && ppBio) {
    const parts = [pub.status ? "Status: " + pub.status : "", pub.bio || ""].filter(Boolean);
    if (parts.length) { ppBio.textContent = parts.join("\n"); ppBioSection.classList.remove("hidden"); }
    else ppBioSection.classList.add("hidden");
  }
  if (ppWebsiteSection && ppWebsite) {
    const site = String(pub.website || "").trim();
    if (site) {
      ppWebsite.textContent = site;
      ppWebsite.href = /^https?:\/\//i.test(site) ? site : `https://${site}`;
      ppWebsiteSection.classList.remove("hidden");
    } else {
      ppWebsiteSection.classList.add("hidden");
    }
  }
  if (ppMemberSince) {
    const created = pub.createdAt?.toDate ? pub.createdAt.toDate().toLocaleDateString() : null;
    ppMemberSince.textContent = created ? `Member since ${created}` : "ChatBox member";
  }
  applyRoleBadge(ppRoleBadge, pub.role);
  if (ppReportBtn) ppReportBtn.disabled = false;

  void syncPublicProfileFriendButton(user);
  publicProfileModal.classList.remove("hidden");
  document.body.classList.add("profile-overlay-open");
}

function closePublicProfile() {
  publicProfileModal?.classList.add("hidden");
  document.body.classList.remove("profile-overlay-open");
}

publicProfileCloseBtn?.addEventListener("click", closePublicProfile);
publicProfileBackdrop?.addEventListener("click", closePublicProfile);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && publicProfileModal && !publicProfileModal.classList.contains("hidden")) closePublicProfile();
});
ppReportBtn?.addEventListener("click", () => {
  const target = publicProfileUser || selectedUser;
  closePublicProfile();
  if (target) openReportModal(target);
});

/* =========================================================
   USER DETAILS PANEL (right slide-in: block / mute / report)
   ========================================================= */

let userPanelOpen = false;
let userPanelTarget = null;

function resolveUserPanelName(target) {
  const uname = String(target?.username || "").replace(/^@+/, "").trim();
  const name = String(target?.name || "").trim();
  return { uname, name: name || (uname ? `@${uname}` : "User") };
}

async function openUserPanel(target) {
  if (!target || !userPanel || !currentUser) return;
  userPanelTarget = target;
  const { uname, name } = resolveUserPanelName(target);

  // Reset badges until the mirror lookup confirms a role.
  applyRoleBadge(upRoleBadge, "");
  applyRoleBadge(chatRoleBadge, "");

  if (upAvatar) {
    void lookupPhoto(target.uid).then((url) => {
      if (url) {
        upAvatar.classList.add("has-photo");
        upAvatar.innerHTML = `<img src="${escapeHTML(url)}" alt="" decoding="async"><span class="avatar-fallback">${escapeHTML(firstLetter(uname || name || "U"))}</span>`;
      } else {
        upAvatar.classList.remove("has-photo");
        upAvatar.textContent = firstLetter(uname || name || "U");
      }
    });
  }
  if (upName) upName.textContent = name;
  if (upUsername) upUsername.textContent = uname ? `@${uname}` : "";

  const presence = presenceDetails.get(target.uid) || {};
  const online = presence.online === true || presenceCache.get(target.uid) === true;
  if (upOnlinePill) {
    upOnlinePill.textContent = online ? "● Online now" : "○ Offline";
    upOnlinePill.classList.toggle("is-online", online);
  }

  // Header mirrors the panel identity.
  if (chatName) chatName.textContent = name;

  const settings = await getDoc(doc(db, "settings", currentUser.uid, "contacts", target.uid))
    .catch(() => null);
  const data = settings?.exists() ? settings.data() || {} : {};
  const muted = data.muted === true;
  const blocked = data.blocked === true;

  if (upMuteRow) upMuteRow.classList.toggle("hidden", blocked);
  if (upMuteToggle) {
    upMuteToggle.checked = muted;
    upMuteToggle.disabled = false;
  }
  if (upBlockBtn) {
    upBlockBtn.textContent = blocked ? "Unblock user" : "🚫 Block user";
    upBlockBtn.classList.toggle("danger", !blocked);
    upBlockBtn.disabled = false;
  }
  if (upReportBtn) upReportBtn.disabled = false;
  if (upUnblockHint) {
    upUnblockHint.classList.toggle("hidden", !blocked);
    upUnblockHint.textContent = blocked
      ? "You blocked this user. Unblock to chat again."
      : "";
  }

  // Email-free public profile enrichment.
  try {
    const pub = await getDoc(doc(db, "publicProfiles", target.uid));
    const pd = pub.exists() ? pub.data() || {} : {};
    if (upName && pd.name) upName.textContent = pd.name;
    if (upBioSection && upBio) {
      const parts = [pd.status ? "Status: " + pd.status : "", pd.bio || ""].filter(Boolean);
      if (parts.length) { upBio.textContent = parts.join("\n"); upBioSection.classList.remove("hidden"); }
      else upBioSection.classList.add("hidden");
    }
    if (upMemberSince) {
      const created = pd.createdAt?.toDate ? pd.createdAt.toDate().toLocaleDateString() : null;
      upMemberSince.textContent = created ? `Member since ${created}` : "ChatBox member";
    }
    applyRoleBadge(upRoleBadge, pd.role);
    applyRoleBadge(chatRoleBadge, pd.role);
  } catch (_) { /* mirror is optional */ }

  setUserPanel(true);
}

function setUserPanel(open) {
  if (!userPanel) return;
  userPanelOpen = open;
  userPanel.classList.toggle("open", open);
  userPanel.setAttribute("aria-hidden", String(!open));
  userPanelBackdrop?.classList.toggle("visible", open);
  if (open) document.body.classList.add("profile-overlay-open");
  else if (!reportModal || reportModal.classList.contains("hidden")) {
    document.body.classList.remove("profile-overlay-open");
  }
}

function closeUserPanel() {
  setUserPanel(false);
  userPanelTarget = null;
}

userPanelCloseBtn?.addEventListener("click", closeUserPanel);
userPanelBackdrop?.addEventListener("click", closeUserPanel);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && userPanelOpen) closeUserPanel();
});

upMuteToggle?.addEventListener("change", async () => {
  if (!currentUser || !userPanelTarget) { if (upMuteToggle) upMuteToggle.checked = false; return; }
  const uid = userPanelTarget.uid;
  const muted = upMuteToggle.checked;
  try {
    await setDoc(doc(db, "settings", currentUser.uid, "contacts", uid), { muted }, { merge: true });
    if (muted) mutedUids.add(uid); else mutedUids.delete(uid);
    showAppToast(muted ? "Notifications muted for this user." : "Notifications unmuted.", "success");
  } catch (error) {
    if (upMuteToggle) upMuteToggle.checked = !muted;
    showAppToast(`Could not update: ${error.message}`, "error");
  }
});

/* Remove friend — the button existed in the panel markup but had no
   handler, so clicking it did nothing. Deleting the composite friendship row
   (legacy_id) is allowed by friendships_delete for either participant; the
   accepted request row is removed too so a re-add starts clean. */
upUnfriendBtn?.addEventListener("click", async () => {
  if (!currentUser || !userPanelTarget || !upUnfriendBtn) return;
  const target = userPanelTarget;
  const uid = target.uid;
  const uname = String(target.username || "").replace(/^@+/, "");
  const original = upUnfriendBtn.textContent;
  upUnfriendBtn.disabled = true;
  upUnfriendBtn.textContent = "Removing…";
  try {
    await deleteDoc(doc(db, "friendships", friendshipId(currentUser.uid, uid)));
    await deleteDoc(doc(db, "friendRequests", friendRequestId(currentUser.uid, uid))).catch(() => {});

    friendIds.delete(uid);
    const cached = usersCache.find((user) => user.uid === uid);
    if (cached) {
      cached.__isFriend = false;
      cached.unreadCount = 0;
    }
    if (selectedUser && selectedUser.uid === uid) closeMobileChat();
    closeUserPanel();
    scheduleUserListRender();
    showAppToast(uname ? `Removed @${uname} from your friends.` : "Friend removed.", "success");
  } catch (error) {
    showAppToast(`Could not remove friend: ${error.message}`, "error");
  } finally {
    upUnfriendBtn.disabled = false;
    upUnfriendBtn.textContent = original || "Remove friend";
  }
});

upBlockBtn?.addEventListener("click", async () => {
  if (!currentUser || !userPanelTarget || !upBlockBtn) return;
  const uid = userPanelTarget.uid;
  upBlockBtn.disabled = true;
  try {
    const ref = doc(db, "settings", currentUser.uid, "contacts", uid);
    const snap = await getDoc(ref);
    const blocked = !(snap.exists() && snap.data()?.blocked === true);
    await setDoc(ref, { blocked }, { merge: true });
    upBlockBtn.textContent = blocked ? "Unblock user" : "🚫 Block user";
    upBlockBtn.classList.toggle("danger", !blocked);
    if (upMuteRow) upMuteRow.classList.toggle("hidden", blocked);
    if (upUnblockHint) {
      upUnblockHint.classList.toggle("hidden", !blocked);
      upUnblockHint.textContent = blocked ? "You blocked this user. Unblock to chat again." : "";
    }
    if (blocked) {
      const request = await getFriendRequestBetween(currentUser.uid, uid).catch(() => null);
      const batch = writeBatch(db);
      if (request) batch.delete(doc(db, "friendRequests", request.id));
      batch.delete(doc(db, "friendships", friendshipId(currentUser.uid, uid)));
      await batch.commit().catch(() => {});
      closeUserPanel();
      closeMobileChat();
      showAppToast("User blocked.", "success");
    } else {
      showAppToast("User unblocked. You can add them as a friend again.", "success");
    }
  } catch (error) {
    showAppToast(`Could not update block: ${error.message}`, "error");
  } finally {
    if (upBlockBtn) upBlockBtn.disabled = false;
  }
});

upReportBtn?.addEventListener("click", () => {
  if (!userPanelTarget) return;
  closeUserPanel();
  openReportModal(userPanelTarget);
});

// Header dots menu: "User details" opens the slide-in panel.
document.getElementById("chatMoreMenu")?.addEventListener("click", (event) => {
  const item = event.target.closest("[data-chat-action]");
  if (!item || !selectedUser) return;
  if (item.dataset.chatAction === "details") openUserPanel(selectedUser);
});

/* =========================================================
   ANTI-DEVTOOLS GUARD (right-click / view-source / devtools)
   Warns, logs to the admin Security view. NOT real security —
   the server-side rules are; this is a polite deterrence layer.
   Admins are exempt.
   ========================================================= */

const SEC_LOG_MAX = 5;
let secLogQueue = Promise.resolve();
let secLogRecent = 0;

function logSecurityEvent(type, detail) {
  const user = currentUser || ChatBoxAuth.user();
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
function handleSecurityViolation(type, detail) {
  const admin = adminNavBtn && !adminNavBtn.classList.contains("hidden");
  if (admin) return; // admins can use devtools for moderation
  showSecurityWarning();
  secWarnCount += 1;
  if (secWarnCount <= SEC_LOG_MAX) logSecurityEvent(type, detail);
}

(function installSecurityGuards() {
  document.addEventListener("contextmenu", (event) => {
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
    const open = window.outerWidth - window.innerWidth > threshold
      || window.outerHeight - window.innerHeight > threshold;
    if (open && !devtoolsOpen) handleSecurityViolation("devtools_open", "Developer tools window detected (size heuristic)");
    devtoolsOpen = open;
  }, 2500);
})();

/* =========================================================
   DYNAMIC TAB TITLE (unread count)
   ========================================================= */

function updateTabTitle() {
  const total = usersCache.reduce((sum, u) => sum + (mutedUids.has(u.uid) ? 0 : (u.unreadCount || 0)), 0);
  document.title = total > 0 ? `(${total}) ChatBox` : "ChatBox";
}
const _renderUsersForTitle = renderUsers;
renderUsers = function (...args) {
  const result = _renderUsersForTitle(...args);
  Promise.resolve(result).finally(updateTabTitle).catch(() => {});
  return result;
};

/* =========================================================
   PROFILE PAGE (own account — edit name anytime,
   username once per 30 days)
   ========================================================= */

let profilePageOpen = false;
const USERNAME_LOCK_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function usernameLockRemaining(usernameChangedAt) {
  if (!usernameChangedAt) return 0;
  const changedAt = typeof usernameChangedAt === "number"
    ? usernameChangedAt
    : (usernameChangedAt.toMillis ? usernameChangedAt.toMillis() : 0);
  if (!changedAt) return 0;
  return Math.max(0, changedAt + USERNAME_LOCK_MS - Date.now());
}

function formatLockRemaining(ms) {
  const days = Math.ceil(ms / 86400000);
  if (days > 1) return `${days} days`;
  const hours = Math.max(1, Math.ceil(ms / 3600000));
  return `${hours} hour${hours === 1 ? "" : "s"}`;
}

function setProfilePage(open) {
  if (!profilePage) return;
  profilePageOpen = open;
  profilePage.classList.toggle("hidden", !open);
  document.body.classList.toggle("profile-overlay-open", open);
  profileNavBtnEl?.classList.toggle("active", open);
  // The profile is its own page: the URL reflects it and can be opened directly.
  try {
    if (open && location.hash !== PROFILE_ROUTE) {
      history.replaceState(null, "", PROFILE_ROUTE);
    } else if (!open && location.hash === PROFILE_ROUTE) {
      history.replaceState(null, "", location.pathname + location.search);
    }
  } catch (_) { /* non-browser context */ }
  if (open) void fillProfilePage();
}

const PROFILE_ROUTE = "#/profile";

// chat.html#/profile opens the profile as soon as the session is ready.
if (location.hash === PROFILE_ROUTE) {
  let hashTries = 0;
  const hashTimer = setInterval(() => {
    if (currentUser) { clearInterval(hashTimer); setProfilePage(true); }
    else if (++hashTries > 60) clearInterval(hashTimer);
  }, 500);
}  profileNavBtnEl?.addEventListener("click", () => setProfilePage(!profilePageOpen));
  // The sidebar identity is a shortcut to your profile too.
  myName?.addEventListener("click", () => setProfilePage(true));
  myName?.style && (myName.style.cursor = "pointer");
profilePageCloseBtn?.addEventListener("click", () => setProfilePage(false));
profilePageBackdrop?.addEventListener("click", () => setProfilePage(false));
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && profilePageOpen) setProfilePage(false);
});

function showProfilePageMessage(text, type = "success") {
  if (!profilePageMessage) return;
  profilePageMessage.textContent = text;
  profilePageMessage.style.color = type === "error" ? "#dc2626" : "#059669";
  clearTimeout(showProfilePageMessage._t);
  showProfilePageMessage._t = setTimeout(() => { if (profilePageMessage) profilePageMessage.textContent = ""; }, 6000);
}

async function fillProfilePage() {
  const user = currentUser || ChatBoxAuth.user();
  if (!user) return;

  let data = {};
  try {
    const snap = await getDoc(doc(db, "users", user.uid));
    if (snap.exists()) data = snap.data() || {};
  } catch (_) {}

  const uname = String(data.username || myProfile.username || "").replace(/^@+/, "");
  const name = String(data.name || user.displayName || "").trim();

  myProfile.uid = user.uid;
  myProfile.name = name;
  myProfile.username = uname;
  myProfile.usernameChangedAt = data.usernameChangedAt || null;
  myProfile.emailVerified = data.emailVerified;
  myProfile.status = String(data.status || "").slice(0, 120);
  myProfile.createdAt = data.createdAt || null;
  myProfile.createdAtMs = data.createdAt?.toDate ? data.createdAt.toDate().getTime() : (typeof data.createdAtMs === "number" ? data.createdAtMs : myProfile.createdAtMs);
  const profileStatusInput = document.getElementById("profileStatusInput");
  if (profileStatusInput) profileStatusInput.value = myProfile.status || "";
  const profileBirthdayInput = document.getElementById("profileBirthdayInput");
  if (profileBirthdayInput) profileBirthdayInput.value = String(data.birthday || "");
  const profilePreviewStatus = document.getElementById("profilePreviewStatus");
  if (profilePreviewStatus) { profilePreviewStatus.textContent = myProfile.status ? myProfile.status : "Set a status — what are you up to?"; profilePreviewStatus.classList.toggle("muted", !myProfile.status); }

  if (profileAvatarLarge) {
    const existing = profileAvatarLarge.querySelector("img");
    const url = safePhotoURL(data.photoURL || "");
    if (url && !existing) {
      profileAvatarLarge.classList.add("has-photo");
      profileAvatarLarge.innerHTML = `<img src="${escapeHTML(url)}" alt="" decoding="async"><span class="avatar-fallback">${escapeHTML(firstLetter(uname || name || "U"))}</span>`;
    } else if (!url && existing) {
      profileAvatarLarge.classList.remove("has-photo");
      profileAvatarLarge.textContent = firstLetter(uname || name || "U");
    }
  }
  if (profileRemovePhotoBtn) profileRemovePhotoBtn.classList.toggle("hidden", !data.photoURL);
  void lookupPhoto(user.uid).then((url) => { if (url && profileAvatarLarge && !profileAvatarLarge.querySelector("img")) {
    profileAvatarLarge.classList.add("has-photo");
    profileAvatarLarge.innerHTML = `<img src="${escapeHTML(url)}" alt="" decoding="async"><span class="avatar-fallback">${escapeHTML(firstLetter(uname || name || "U"))}</span>`;
    if (profileRemovePhotoBtn) profileRemovePhotoBtn.classList.remove("hidden");
  } });
  if (profilePreviewName) profilePreviewName.textContent = name || uname || "User";
  if (profilePreviewUsername) profilePreviewUsername.textContent = uname ? `@${uname}` : "@—";
  if (profileEmailInput) profileEmailInput.value = user.email || "";

  // Account details from account creation (member since / provider / status).
  const providerId = String(user.providerData?.[0]?.providerId || "password");
  const providerLabel = providerId.includes("google") ? "Google account"
    : providerId.includes("password") ? "Email + password" : providerId;
  if (profileProvider) profileProvider.textContent = providerLabel;
  if (profileMemberSince) {
    const created = data.createdAt?.toDate
      ? data.createdAt.toDate().toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })
      : null;
    profileMemberSince.textContent = created || "—";
  }
  if (profileVerified) {
    const verified = isTrustedVerified(user) || data.emailVerified === true;
    profileVerified.textContent = verified ? "✓ Verified" : "⏳ Not verified yet";
    profileVerified.style.color = verified ? "#059669" : "#b45309";
  }
  void lookupRole(user.uid).then((role) => applyRoleBadge(profilePreviewRole, role));
  if (profileNameInput) profileNameInput.value = name;
  if (profileUsernameInput) {
    profileUsernameInput.value = uname;
    const remaining = usernameLockRemaining(myProfile.usernameChangedAt);
    const locked = remaining > 0;
    profileUsernameInput.readOnly = locked;
    if (profileUsernameHint) {
      profileUsernameHint.textContent = locked
        ? `🔒 You can change your username again in ${formatLockRemaining(remaining)}.`
        : "You can change your username once every 30 days.";
    }
  }
}

/* ── Profile-photo upload ───────────────────────────────────
   Client-side resize to 256×256 JPEG (~28KB) → data-URL in the public
   mirror. No storage bucket needed; visible to everyone, everywhere.
   Self-write only — the rules reject any other uid.
------------------------------------------------------------- */
function fileToCompressedDataURL(file) {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpe?g|webp|gif)$/.test(file.type)) return reject(new Error("Choose a PNG, JPEG, WebP or GIF image."));
    if (file.size > 8 * 1024 * 1024) return reject(new Error("Image too large — pick one under 8 MB."));
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read that image."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("That file is not a valid image."));
      img.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = 256; canvas.height = 256;
        const ctx = canvas.getContext("2d");
        // Center-crop to square, then downscale — no distortion.
        const side = Math.min(img.naturalWidth, img.naturalHeight);
        ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 256, 256);
        let out = canvas.toDataURL("image/jpeg", 0.82);
        if (out.length > 38000) out = canvas.toDataURL("image/jpeg", 0.68);
        if (out.length > 38000) return reject(new Error("Image could not be compressed small enough — try another."));
        resolve(out);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

function applyMyPhotoEverywhere(url) {
  photoCache.set(currentUser?.uid || "", url);
  const paint = (el) => {
    if (!el) return;
    if (url) {
      el.classList.add("has-photo");
      const fb = el.getAttribute("data-fallback") || el.textContent || "?";
      el.setAttribute("data-fallback", fb);
      el.innerHTML = `<img src="${escapeHTML(url)}" alt="" decoding="async"><span class="avatar-fallback">${escapeHTML(fb)}</span>`;
    } else {
      el.classList.remove("has-photo");
      el.textContent = el.getAttribute("data-fallback") || "?";
    }
  };
  paint(myAvatar); paint(chatAvatar); paint(profileAvatarLarge); paint(ppAvatar);
  const panelAvatar = document.getElementById("upAvatar");
  paint(panelAvatar);
  // Nav-rail profile avatar (top-right icon shows YOUR photo too).
  const navAvatar = document.getElementById("navProfileAvatar");
  if (navAvatar) {
    if (url) {
      navAvatar.classList.add("has-photo");
      navAvatar.innerHTML = `<img src="${escapeHTML(url)}" alt="" decoding="async">`;
    } else {
      navAvatar.classList.remove("has-photo");
      navAvatar.textContent = "?";
    }
  }
}

profilePhotoBtn?.addEventListener("click", () => profilePhotoInput?.click());

profilePhotoInput?.addEventListener("change", async () => {
  const user = currentUser || ChatBoxAuth.user();
  const file = profilePhotoInput?.files?.[0];
  if (profilePhotoInput) profilePhotoInput.value = "";
  if (!user || !file) return;
  profilePhotoBtn && (profilePhotoBtn.disabled = true);
  try {
    const dataUrl = await fileToCompressedDataURL(file);
    await syncPublicProfile(user.uid, { photoURL: dataUrl });
    await setDoc(doc(db, "users", user.uid), { photoURL: dataUrl }, { merge: true }).catch(() => {});
    applyMyPhotoEverywhere(dataUrl);
    if (profileRemovePhotoBtn) profileRemovePhotoBtn.classList.remove("hidden");
    showProfilePageMessage("Profile photo updated — visible to everyone now.");
  } catch (error) {
    showProfilePageMessage(error?.message || "Could not upload that image.", "error");
  } finally {
    if (profilePhotoBtn) profilePhotoBtn.disabled = false;
  }
});

profileRemovePhotoBtn?.addEventListener("click", async () => {
  const user = currentUser || ChatBoxAuth.user();
  if (!user) return;
  try {
    await syncPublicProfile(user.uid, { photoURL: "" });
    await setDoc(doc(db, "users", user.uid), { photoURL: "" }, { merge: true }).catch(() => {});
    applyMyPhotoEverywhere("");
    if (profileRemovePhotoBtn) profileRemovePhotoBtn.classList.add("hidden");
    showProfilePageMessage("Profile photo removed.");
  } catch (_) {
    showProfilePageMessage("Could not remove the photo — try again.", "error");
  }
});

profileViewPublicBtn?.addEventListener("click", () => {
  setProfilePage(false);
  if (myProfile.uid) {
    openPublicProfile({ uid: myProfile.uid, username: myProfile.username });
  }
});

profileSaveBtn?.addEventListener("click", async () => {
  const user = currentUser || ChatBoxAuth.user();
  if (!user || !profileSaveBtn) return;

  const newName = (profileNameInput?.value || "").trim().slice(0, 40);
  const newUsername = (profileUsernameInput?.value || "").trim().replace(/^@+/, "").toLowerCase();
  const oldUsername = String(myProfile.username || "").replace(/^@+/, "").toLowerCase();

  if (!newName) return showProfilePageMessage("Name cannot be empty.", "error");
  if (!/^[a-z0-9_]{3,24}$/.test(newUsername)) {
    return showProfilePageMessage("Username must be 3–24 characters: a-z, 0-9, underscore.", "error");
  }

  const remaining = usernameLockRemaining(myProfile.usernameChangedAt);
  const usernameChanging = newUsername !== oldUsername;

  if (usernameChanging && remaining > 0) {
    return showProfilePageMessage(`🔒 Username locked — try again in ${formatLockRemaining(remaining)}.`, "error");
  }

  profileSaveBtn.disabled = true;
  const originalLabel = profileSaveBtn.textContent;
  profileSaveBtn.textContent = "Saving…";

  try {
    if (usernameChanging) {
      // 1) Is the new username free?
      const newClaim = await getDoc(doc(db, "usernames", newUsername));
      if (newClaim.exists() && newClaim.data()?.uid !== user.uid) {
        throw new Error("That username is already taken.");
      }

      // 2) Move the claim (rules enforce the 30-day lock server-side too).
      const nowMs = Date.now();
      if (oldUsername) {
        await deleteDoc(doc(db, "usernames", oldUsername));
      }
      await setDoc(doc(db, "usernames", newUsername), {
        uid: user.uid,
        username: newUsername,
        usernameChangedAt: nowMs,
        createdAt: serverTimestamp()
      });

      // 3) Update private profile.
      await setDoc(doc(db, "users", user.uid), {
        username: newUsername,
        name: newName,
        status: String(document.getElementById("profileStatusInput")?.value||"").trim().slice(0,120),
        birthday: String(document.getElementById("profileBirthdayInput")?.value||"").trim(),
        usernameChangedAt: nowMs,
        lastSeen: serverTimestamp()
      }, { merge: true });

      // 4) Update the public mirror.
      await syncPublicProfile(user.uid, {
        username: newUsername,
        name: newName,
        status: String(document.getElementById("profileStatusInput")?.value||"").trim().slice(0,120),
        birthday: String(document.getElementById("profileBirthdayInput")?.value||"").trim(),
        usernameChangedAt: nowMs,
        lastSeen: serverTimestamp()
      });

      myProfile.username = newUsername;
      myProfile.usernameChangedAt = nowMs;
    } else {
      // Name-only change (status/photo edits land here too).
      const nextStatus = String(document.getElementById("profileStatusInput")?.value||"").trim().slice(0,120);
      const birthdayRaw = String(document.getElementById("profileBirthdayInput")?.value||"").trim();
      if (birthdayRaw && !/^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/.test(birthdayRaw)) {
        showProfilePageMessage("Birthday must look like 04-18 (month-day).", "error");
        return;
      }
      const nextBirthday = birthdayRaw;
      await setDoc(doc(db, "users", user.uid), {
        name: newName,
        status: nextStatus,
        birthday: nextBirthday,
        lastSeen: serverTimestamp()
      }, { merge: true });
      await syncPublicProfile(user.uid, {
        name: newName,
        status: nextStatus,
        birthday: nextBirthday,
        lastSeen: serverTimestamp()
      });
      myProfile.status = nextStatus;
      myProfile.birthday = nextBirthday;
    }

    try { await updateProfile(user, { displayName: newName }); } catch (_) {}

    myProfile.name = newName;
    showProfilePageMessage("Profile updated ✓");
    showAppToast("Profile updated", "success");
    void fillProfilePage();
    myName.textContent = myProfile.username ? `@${myProfile.username}` : newName;
    myAvatar.textContent = firstLetter(myProfile.username || newName);
  } catch (error) {
    console.error("Profile update failed:", error);
    showProfilePageMessage(error.message || "Could not update profile.", "error");
  } finally {
    profileSaveBtn.disabled = false;
    profileSaveBtn.textContent = originalLabel;
  }
});

/* =========================================================
   DELETE ACCOUNT (profile danger zone)
   Two-step confirm: reveal → type DELETE → cleanup → Auth delete.
   ========================================================= */

const profileDeleteAccountBtn = document.getElementById("profileDeleteAccountBtn");
const profileDeleteConfirm = document.getElementById("profileDeleteConfirm");
const profileDeleteInput = document.getElementById("profileDeleteInput");
const profileDeleteCancelBtn = document.getElementById("profileDeleteCancelBtn");
const profileDeleteConfirmBtn = document.getElementById("profileDeleteConfirmBtn");

profileDeleteAccountBtn?.addEventListener("click", () => {
  profileDeleteConfirm?.classList.remove("hidden");
  profileDeleteAccountBtn.classList.add("hidden");
  // Clerk accounts are Google accounts: the session is the credential.
  profileDeleteInput?.focus();
});

profileDeleteCancelBtn?.addEventListener("click", () => {
  profileDeleteConfirm?.classList.add("hidden");
  profileDeleteAccountBtn?.classList.remove("hidden");
  if (profileDeleteInput) profileDeleteInput.value = "";
  if (profileDeleteConfirmBtn) profileDeleteConfirmBtn.disabled = true;
});

profileDeleteInput?.addEventListener("input", () => {
  if (profileDeleteConfirmBtn) {
    profileDeleteConfirmBtn.disabled = (profileDeleteInput.value || "").trim().toUpperCase() !== "DELETE";
  }
});

profileDeleteConfirmBtn?.addEventListener("click", async () => {
  const user = currentUser || ChatBoxAuth.user();
  if (!user || !profileDeleteConfirmBtn) return;
  if ((profileDeleteInput?.value || "").trim().toUpperCase() !== "DELETE") return;

  // No password step: a Clerk/Google session is the only credential.

  profileDeleteConfirmBtn.disabled = true;
  profileDeleteConfirmBtn.textContent = "Deleting…";

  try {
    // The Clerk session is the only credential; there is no Firebase password
    // to re-authenticate before deleting the account.
    const uid = user.uid;
    // Read the username FRESH — myProfile may not be populated yet if the
    // profile page was just opened (async fill). An orphaned claim would
    // permanently block re-registration with that handle.
    let username = String(myProfile.username || "").replace(/^@+/, "").toLowerCase();
    try {
      const freshProfile = await getDoc(doc(db, "users", uid));
      const freshUname = String(freshProfile.exists() ? freshProfile.data()?.username : "").replace(/^@+/, "").toLowerCase();
      if (freshUname) username = freshUname;
    } catch (_) { /* fall back to the cached value */ }

    // 1) Release the username claim so the handle becomes available again
    //    (rules let the owner delete it any time — the 30-day lock only
    //    guards claim MOVES, not account deletion).
    if (username && /^[a-z0-9_]{3,24}$/.test(username)) {
      const claim = await getDoc(doc(db, "usernames", username)).catch(() => null);
      if (claim?.exists() && claim.data()?.uid === uid) {
        await deleteDoc(doc(db, "usernames", username)).catch(() => {});
      }
    }

    // 2) Wipe friends: friendships + every request in either direction.
    try {
      const friendSnaps = await getDocs(collection(db, "friendships"));
      await Promise.all(friendSnaps.docs
        .filter((d) => d.data()?.user1Id === uid || d.data()?.user2Id === uid)
        .map((d) => deleteDoc(d.ref).catch(() => {})));
    } catch (_) {}
    try {
      const reqSnaps = await getDocs(collection(db, "friendRequests"));
      await Promise.all(reqSnaps.docs
        .filter((d) => d.data()?.senderId === uid || d.data()?.receiverId === uid)
        .map((d) => deleteDoc(d.ref).catch(() => {})));
    } catch (_) {}

    // 3) Private profile + public mirror (unread subcollection entries
    //    become orphaned and inaccessible — harmless).
    await Promise.allSettled([
      deleteDoc(doc(db, "users", uid)),
      deleteDoc(doc(db, "publicProfiles", uid))
    ]);

    // 4) Finally remove the Auth account (rules don't apply to Auth).
    await deleteAuthUser(user);

    showAppToast("Account deleted. Goodbye 👋", "success");
    window.location.replace("index.html?account=removed");
  } catch (error) {
    const code = String(error?.code || "");
    if (code.includes("wrong-password")) {
      showProfilePageMessage("That password is incorrect. Nothing was deleted.", "error");
    } else if (code.includes("requires-recent-login")) {
      showProfilePageMessage("For safety, please sign out, sign back in, then delete your account.", "error");
    } else if (code.includes("too-many-requests")) {
      showProfilePageMessage("Too many attempts — wait a moment and try again.", "error");
    } else {
      showProfilePageMessage(error?.message || "Could not delete the account.", "error");
    }
    profileDeleteConfirmBtn.disabled = false;
    profileDeleteConfirmBtn.textContent = "Delete forever";
  }
});

/* =========================================================
   SELECT USER
   ========================================================= */


function closeMobileChat() {
  // Clear the group typing row while its id is still known, then leave.
  if (typeof clearGroupTyping === "function") clearGroupTyping();
  selectedUser = null;
  activeGroupId = null;
  delete document.body.dataset.chatId;
  // UI layer (src/ui/chat-theme.js) falls back to the default backdrop.
  window.dispatchEvent(new CustomEvent("chatbox:conversation", { detail: { id: "" } }));
  document.body.classList.remove("chat-open", "group-mode");
  document.querySelector(".app")?.classList.remove("chat-open");
  chatPanel?.classList.add("hidden");
  emptyChat?.classList.remove("hidden");
  // Drops our own typing row: the DM one through lastTypingRef, nothing else
  // is left to clear here because selectedUser is already null.
  stopTypingWatcher();
  if (unsubscribeMessages) {
    unsubscribeMessages();
    unsubscribeMessages = null;
  }
  if (typeof groupMessagesUnsubscribe !== "undefined" && groupMessagesUnsubscribe) {
    groupMessagesUnsubscribe();
    groupMessagesUnsubscribe = null;
  }
  if (typeof groupTypingUnsub !== "undefined" && groupTypingUnsub) {
    groupTypingUnsub();
    groupTypingUnsub = null;
  }
  renderUsers();
}
document.getElementById("chatBackBtn")?.addEventListener("click", closeMobileChat);

function selectUser(user) {

  selectedUser = user;
  document.body.classList.remove("group-mode");
  // Leaving a group thread: drop its typing row and listener so 1:1 messages
  // own the panel.
  if (activeGroupId) {
    if (typeof clearGroupTyping === "function") clearGroupTyping();
    activeGroupId = null;
    if (typeof groupMessagesUnsubscribe !== "undefined" && groupMessagesUnsubscribe) {
      groupMessagesUnsubscribe();
      groupMessagesUnsubscribe = null;
    }
  }
  chatAvatar?.classList.remove("has-photo");
  closeChatSearch();

  // Chat themes are stored per conversation — tell the UI layer which one is open.
  document.body.dataset.chatId = user.uid;
  window.dispatchEvent(new CustomEvent("chatbox:conversation", { detail: { id: user.uid } }));

  // If this user blocked us, show a notice instead of opening the chat.
  getDoc(doc(db, "settings", user.uid, "contacts", currentUser.uid))
    .then((snap) => {
      if (snap.exists() && snap.data()?.blocked === true) {
        selectedUser = null;
        renderUsers();
        showAppToast("This user is not accepting messages right now.", "error");
      }
    })
    .catch(() => {});

  emptyChat.classList.add("hidden");

  chatPanel.classList.remove("hidden");
  document.body.classList.add("chat-open");
  document.querySelector(".app")?.classList.add("chat-open");


  const name = resolveUserDisplayName(user);

  chatName.textContent = name;

  chatAvatar.textContent =
    firstLetter(name);
  chatAvatar.removeAttribute("data-fallback");
  chatAvatar.setAttribute("data-fallback", firstLetter(name));
  void lookupPhoto(user.uid).then((url) => {
    if (!chatAvatar) return;
    if (url) {
      chatAvatar.classList.add("has-photo");
      chatAvatar.innerHTML = `<img src="${escapeHTML(url)}" alt="" decoding="async"><span class="avatar-fallback">${escapeHTML(firstLetter(name))}</span>`;
    } else {
      chatAvatar.classList.remove("has-photo");
      chatAvatar.textContent = firstLetter(name);
    }
  });


  chatStatus.textContent =
    "";
  const presence = presenceDetails.get(user.uid) || {};
  setStatusElement(chatStatus, presence.online === true, presence.lastSeen);
  chatStatus.classList.toggle("idle", presence.online === true && presence.idle === true);

  watchTyping(user.uid);


  /*
   Re-render sidebar
  */

  renderUsers();


  /*
   Load messages
  */

  subscribeToMessages();

}


/* =========================================================
   CONVERSATION ID
   ========================================================= */

function conversationId(
  uid1,
  uid2
) {

  return [
    uid1,
    uid2
  ]
    .sort()
    .join("_");

}


/* =========================================================
   REALTIME MESSAGES
   ========================================================= */

let messagesRenderedOnce = false;

/** Full hover timestamp, e.g. "10/7/2026, 3:42 PM". */
function fullTimestamp(date) {
  try {
    return date.toLocaleString(undefined, {
      month: "numeric", day: "numeric", year: "numeric",
      hour: "numeric", minute: "2-digit"
    });
  } catch (_) {
    return date.toLocaleString();
  }
}

/** Relative label from epoch ms (kept separate from relativeTime(), which
 *  expects a Firestore Timestamp). */
function relativeTimeFromMs(ms) {
  const seconds = Math.max(0, Math.floor((Date.now() - Number(ms || 0)) / 1000));
  if (seconds < 10) return "just now";
  if (seconds < 60) return seconds + " sec ago";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes + " min ago";
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + " hr ago";
  const days = Math.floor(hours / 24);
  return days + " day" + (days === 1 ? "" : "s") + " ago";
}

/** True when the message body is nothing but emoji (Discord jumbo style). */
function isEmojiOnly(text) {
  const raw = String(text || "").trim();
  if (!raw || raw.length > 24) return false;
  const compact = raw.replace(/[\s\uFE0F\u200D]/g, "");
  if (!compact) return false;
  try {
    return /^[\p{Extended_Pictographic}\p{Emoji_Modifier}\u20E3]+$/u.test(compact);
  } catch (_) {
    return false;
  }
}

/** 60s refresh for every visible relative timestamp. */
if (typeof window !== "undefined" && !window.__chatboxRelTimeTimer) {
  window.__chatboxRelTimeTimer = window.setInterval(() => {
    document.querySelectorAll("#messages .msg-rel-time[data-ms]").forEach((node) => {
      node.textContent = relativeTimeFromMs(node.dataset.ms);
    });
  }, 60000);
}

async function subscribeToMessages() {


  if (unsubscribeMessages) {

    unsubscribeMessages();

    unsubscribeMessages = null;

  }


  messagesRenderedOnce = false;
  messagesEl.innerHTML =
    `
    <div class="empty">
      Loading messages...
    </div>
    `;


  if (
    !currentUser ||
    !selectedUser
  ) {

    return;

  }

  if (!(await areFriends(currentUser.uid, selectedUser.uid))) {
    messageForm?.classList.add("friend-locked");
    messagesEl.innerHTML = `<div class="empty">Become friends to start chatting.</div>`;
    return;
  }

  // Blocked either way → no conversation view.
  try {
    const [theyBlocked, iBlocked] = await Promise.all([
      getDoc(doc(db, "settings", selectedUser.uid, "contacts", currentUser.uid)),
      getDoc(doc(db, "settings", currentUser.uid, "contacts", selectedUser.uid))
    ]);
    if (theyBlocked.exists() && theyBlocked.data()?.blocked === true) {
      messageForm?.classList.add("friend-locked");
      messagesEl.innerHTML = `<div class="empty">This user is not accepting messages right now.</div>`;
      return;
    }
    if (iBlocked.exists() && iBlocked.data()?.blocked === true) {
      messageForm?.classList.add("friend-locked");
      messagesEl.innerHTML = `<div class="empty">You blocked this user. Unblock them from their profile panel.</div>`;
      return;
    }
  } catch (_) { /* settings are optional */ }

  messageForm?.classList.remove("friend-locked");


  const chatId =
    conversationId(
      currentUser.uid,
      selectedUser.uid
    );


  const messagesRef =
    collection(
      db,
      "chats",
      chatId,
      "messages"
    );


  const q =
    query(
      messagesRef,
      orderBy(
        "createdAt",
        "asc"
      )
    );


  unsubscribeMessages =
    onSnapshot(

      q,

      (snapshot) => {

        const wasNearBottom =
          messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 140;
        const firstPaint = !messagesRenderedOnce;
        const lastReadKey = "chatbox:lastRead:" + chatId + ":" + currentUser.uid;
        let lastReadMs = Number(localStorage.getItem(lastReadKey) || 0) || 0;
        let insertedNewSeparator = false;
        let previousSenderId = null;
        let previousMessageMs = 0;

        // Build off-DOM and swap once: emptying the live list mid-render made
        // images/audio re-layout and the whole screen blink on every update.
        const prevScrollTop = messagesEl.scrollTop;
        const renderBuffer = document.createElement("div");
        renderBuffer.className = "messages-inner";

        void ensureMutedCache();

        let renderedMessages = 0;
        let previousDateKey = "";
        // Read once per render — reading it per message made long chats crawl.
        const hiddenSet = loadLocalSet(localHiddenKey);


        if (snapshot.empty) {

          const emptyNode = document.createElement("div");
          emptyNode.className = "empty";
          emptyNode.textContent = "No messages yet. Say hello!";
          messagesEl.replaceChildren(emptyNode);

          return;

        }


        snapshot.forEach((item) => {
            const data = item.data();
            const messageDate = data.createdAt?.toDate?.() || new Date();
            const dateKey = messageDate.toDateString();
            const dateLabel = dateSeparatorLabel(messageDate);
            const ms = messageDate.getTime();
            const isOwn = data.senderId === currentUser.uid;
            const senderUser = isOwn ? currentUser : selectedUser;
            const senderName = resolveUserDisplayName(senderUser || {});
            const textBody = String(data.text || "");
            const reactions = data.reactions || {};
            const pinned = data.pinned === true;
            const status = String(data.status || "sent");
            const hidden = hiddenSet.has(item.id);
            const url = firstUrl(textBody);

            let ticks = "";
            if (isOwn) {
              if (status === "seen") ticks = '<span class="message-ticks seen">✓✓</span>';
              else if (status === "delivered") ticks = '<span class="message-ticks delivered">✓✓</span>';
              else ticks = '<span class="message-ticks single">✓</span>';
            }

            /* ── date separator (pill centered on a full-width rule) ── */
            let newDay = false;
            if (dateKey !== previousDateKey) {
              const separator = document.createElement("div");
              separator.className = "date-separator";
              separator.setAttribute("role", "separator");
              separator.innerHTML = `<span>${escapeHTML(String(dateLabel).toUpperCase())}</span>`;
              renderBuffer.appendChild(separator);
              previousDateKey = dateKey;
              previousSenderId = null;
              previousMessageMs = 0;
              newDay = true;
            }

            /* ── NEW separator: first message after the last read marker ── */
            if (!insertedNewSeparator && lastReadMs > 0 && ms > lastReadMs + 1000) {
              const nl = document.createElement("div");
              nl.className = "new-separator";
              nl.setAttribute("role", "separator");
              nl.innerHTML = "<span>NEW</span>";
              renderBuffer.appendChild(nl);
              insertedNewSeparator = true;
            }

            /* ── grouping: same sender, same day, within 5 minutes ── */
            const sameGroup =
              !newDay &&
              previousSenderId === data.senderId &&
              ms - previousMessageMs <= 5 * 60 * 1000;
            previousSenderId = data.senderId;
            previousMessageMs = ms;

            const row = document.createElement("div");
            row.className =
              "message-row " +
              (isOwn ? "sent" : "received") +
              (sameGroup ? " msg-continuation" : " msg-group-start");
            row.dataset.fulltime = fullTimestamp(messageDate);

            const initial = firstLetter(senderName);
            const avatar = avatarHTML(data.senderId, initial, "msg-avatar");
            const head = (isOwn || sameGroup)
              ? ""
              : `<div class="msg-head"><span class="msg-author">${escapeHTML(senderName)}</span></div>`;

            row.innerHTML = `<div class="msg-avatar-slot">${avatar}</div><div class="msg-body">${head}</div>`;
            const body = row.querySelector(".msg-body");

            const reactionEntries = Object.entries(reactions);
            const uniqEmojis = [...new Set(reactionEntries.map(([, e]) => e))].slice(0, 3);
            const myReaction = reactions[currentUser.uid] || "";
            const who = reactionEntries.length
              ? (myReaction
                  ? `You${reactionEntries.length > 1 ? " + " + (reactionEntries.length - 1) + " others" : ""}`
                  : `${reactionEntries.length} reaction${reactionEntries.length > 1 ? "s" : ""}`)
              : "";
            const reactionSummary = reactionEntries.length
              ? `<button type="button" class="reaction-summary" data-message-action="react-toggle" aria-label="Message reactions ${reactionEntries.length}">${uniqEmojis.map((e) => escapeHTML(String(e))).join("")}${reactionEntries.length > 1 ? `<span class="reaction-count">${reactionEntries.length}</span>` : ""}<span class="reaction-tooltip">${escapeHTML(who)}</span></button>`
              : "";
            const pinnedLabel = pinned ? `<div class="message-pin-badge">📌 Pinned</div>` : "";
            const translated = data.translatedText
              ? `<div class="message-translation"><span class="message-meta-label">Translated</span> ${escapeHTML(String(data.translatedText))}</div>`
              : "";
            const reply = data.replyTo || null;
            const replyBlock = reply?.text || reply?.name
              ? `<div class="reply-quote" data-reply-to="${escapeHTML(reply.id || "")}"><span class="reply-quote-name">${escapeHTML(reply.name || "")}</span><span class="reply-quote-text">${escapeHTML(String(reply.text || "").slice(0, 120))}</span></div>`
              : "";
            const hiddenNote = hidden ? `<div class="message-meta-label">Hidden from your view</div>` : "";
            const forwarded = /^\[Forwarded\]/.test(textBody) ? `<span class="message-meta-label">Forwarded</span>` : "";

            const quick = ["👍", "❤️", "😂", "😮", "😢", "🙏"];
            const toolbar = `
              <div class="msg-toolbar" role="toolbar" aria-label="Message actions" tabindex="-1">
                <div class="msg-toolbar-row reactions" aria-label="Quick reactions">
                  ${quick.map((e) => `<button type="button" class="msg-emoji-btn" data-message-action="react-set" data-emoji="${e}" aria-label="React with ${e}" title="React ${e}">${e}</button>`).join("")}
                  <button type="button" class="msg-emoji-btn" data-message-action="react" aria-label="Open reactions" title="Reactions">🙂</button>
                </div>
                <div class="msg-toolbar-row actions">
                  <button type="button" class="msg-act-btn" data-message-action="reply" aria-label="Reply"><span aria-hidden="true">↩</span> Reply</button>
                  <button type="button" class="msg-act-btn" data-message-action="forward" aria-label="Forward"><span aria-hidden="true">➦</span> Forward</button>
                  <button type="button" class="msg-act-btn" data-message-action="pin" aria-label="${pinned ? "Unpin message" : "Pin message"}"><span aria-hidden="true">📌</span> ${pinned ? "Unpin" : "Pin"}</button>
                  <button type="button" class="msg-act-btn" data-message-action="delete" aria-label="Delete message"><span aria-hidden="true">🗑</span> Delete</button>
                  <button type="button" class="msg-act-btn msg-more-btn" data-message-action="more-menu" aria-label="More actions" title="More" aria-haspopup="true">⋯</button>
                </div>
              </div>`;

            const bubble = document.createElement("div");
            bubble.className = "message " + (isOwn ? "sent" : "received");
            if (hidden) bubble.classList.add("message-local-hidden");
            if (isEmojiOnly(textBody)) bubble.classList.add("emoji-only");
            bubble.innerHTML = `
              <label class="msg-select-box"><input type="checkbox" data-select-msg="${escapeHTML(item.id)}" aria-label="Select message"></label>
              ${pinnedLabel}
              ${replyBlock}
              ${hiddenNote}
              ${data.fileUrl && data.type !== "text" ? "" : `<p>${escapeHTML(textBody)}</p>`}
              ${attachmentHTML(data)}
              ${translated}
              ${reactionSummary}
              ${toolbar}`;

            bubble.dataset.messageId = item.id;
            bubble.dataset.messageText = textBody;
            bubble.dataset.reactions = JSON.stringify(reactions);
            bubble.dataset.pinned = pinned ? "1" : "";
            bubble.dataset.senderId = String(data.senderId || "");
            bubble.dataset.status = status;
            bubble.dataset.hasUrl = url ? "1" : "";
            bubble.tabIndex = 0;

            if (Date.now() - ms < 15000) bubble.classList.add("msg-new");

            const meta = document.createElement("div");
            meta.className = "msg-meta";
            meta.innerHTML = `
              ${forwarded}
              <span class="msg-rel-time" data-ms="${ms}">${relativeTimeFromMs(ms)}</span>
              ${data.editedAt ? '<span class="message-meta-label">edited</span>' : ""}
              ${ticks}`;
            body.appendChild(bubble);
            body.appendChild(meta);
            renderBuffer.appendChild(row);
            renderedMessages += 1;

            /* delivery + seen receipts, sound for fresh arrivals */
            if (data.receiverId === currentUser.uid && data.senderId !== currentUser.uid) {
              const messageRef = doc(db, "chats", chatId, "messages", item.id);
              if (data.status !== "seen") {
                updateDoc(messageRef, { status: "seen" }).catch((error) => {
                  console.error("Could not mark message as seen:", error);
                });
              }
              if (Date.now() - ms < 15000 && !mutedUids.has(data.senderId)) {
                playMessageSound();
              }
            }
          }
        );

        if (!renderedMessages) {
          const emptyNode = document.createElement("div");
          emptyNode.className = "empty";
          emptyNode.textContent = "No messages yet. Say hello!";
          messagesEl.replaceChildren(emptyNode);
        } else {
          messagesEl.replaceChildren(renderBuffer);
        }

        if (!renderedMessages) {
          // nothing to scroll to
        } else if (wasNearBottom || firstPaint) {
          messagesEl.scrollTo({
            top: messagesEl.scrollHeight,
            behavior: firstPaint ? "auto" : "smooth"
          });
          const stamps = messagesEl.querySelectorAll(".msg-rel-time[data-ms]");
          const newest = stamps[stamps.length - 1];
          const newestMs = Number(newest?.dataset.ms || 0);
          if (newestMs) {
            try { localStorage.setItem(lastReadKey, String(newestMs)); } catch (_) {}
          }
        } else {
          // Reading history: keep the reader exactly where they were.
          messagesEl.scrollTop = prevScrollTop;
          const jump = document.getElementById("scrollToLatestBtn");
          if (jump) {
            jump.textContent = "↓ New messages";
            jump.classList.remove("hidden");
          }
        }

        messagesRenderedOnce = true;

      },


      (error) => {

        console.error(
          "Messages error:",
          error
        );


        messagesEl.innerHTML =
          `
          <div class="empty">
            Could not load messages:
            ${escapeHTML(error.message)}
          </div>
          `;

      }

    );

}


/* =========================================================
   SEND TEXT MESSAGE
   ========================================================= */

let sendingMessage = false;

messageForm?.addEventListener("submit", async (e) => {
  e.preventDefault();

  if (!(currentUser || ChatBoxAuth.user()) || !currentUser || (currentUser || ChatBoxAuth.user()).uid !== currentUser.uid) {
    currentUser = null;
    window.location.replace("index.html");
    return;
  }

  // A held Enter key or a double tap used to queue the same text twice.
  if (sendingMessage) return;

  const text = sanitizeMessage(messageInput.value);
  if (!text || !currentUser) return;
  if (!activeGroupId && !selectedUser) return;

  const replySnapshot = pendingReply?.id ? { ...pendingReply } : null;
  const editingId = pendingEdit?.id || null;

  // Empty the composer now, before any await: the send uses the captured text,
  // so whatever the round trip does the box is clean and cannot re-send.
  messageInput.value = "";
  autosizeComposer();
  syncSendState();
  renderComposerChip(null);

  sendingMessage = true;
  try {
    if (editingId) {
      const messageRef = doc(db, "chats", conversationId(currentUser.uid, selectedUser.uid), "messages", editingId);
      await updateDoc(messageRef, { text, editedAt: serverTimestamp() });
      messageInput.focus();
      showAppToast("Message edited.", "success");
      return;
    }
    enforceSendRateLimit();
    // Paint the bubble immediately; the Firestore snapshot replaces it.
    const pendingNode = appendPendingMessage(text);
    try {
      if (activeGroupId) {
        await createGroupMessage({ type: "text", text, replyTo: replySnapshot });
      } else {
        await createMessage({
          type: "text",
          text,
          status: "sent",
          ...(replySnapshot ? { replyTo: replySnapshot } : {})
        });
      }
    } catch (sendError) {
      pendingNode?.remove();
      throw sendError;
    }
    messageInput.focus();
  } catch (error) {
    console.error(error);
    // Give the text back so nothing is lost.
    if (!messageInput.value) {
      messageInput.value = text;
      autosizeComposer();
      syncSendState();
    }
    showAppToast("Message could not be sent: " + error.message, "error");
  } finally {
    sendingMessage = false;
  }
});


async function createMessage(payload) {
  if (
    !(currentUser || ChatBoxAuth.user()) ||
    !currentUser ||
    (currentUser || ChatBoxAuth.user()).uid !== currentUser.uid ||
    !selectedUser
  ) {
    window.location.replace("index.html");
    throw new Error("No chat selected.");
  }

  // Hard client gate: unverified accounts cannot send messages to friends.
  // Google accounts are trusted-verified by Google itself.
  if (!isTrustedVerified(currentUser || ChatBoxAuth.user())) {
    showAppToast("Your email is not verified, so messaging is locked.", "error");
    throw new Error("Email verification required to send messages.");
  }

  if (!(await areFriendsCached(currentUser.uid, selectedUser.uid))) {
    throw new Error("You can only message accepted friends.");
  }

  const type = payload.type || "text";

  // Text messages require non-empty body.
  // File and voice messages carry text as a label/filename — allow empty.
  const text = sanitizeMessage(payload.text);
  if (type === "text" && !text) {
    throw new Error("Message cannot be empty.");
  }

  // A data: URL this large would blow the rule's field cap and come back as
  // "permission denied", so refuse it here with an honest message.
  if (payload.fileUrl && String(payload.fileUrl).length > 850000) {
    throw new Error("that attachment is too large to send. Try a smaller photo or file.");
  }

  const chatId = conversationId(currentUser.uid, selectedUser.uid);
  const messagesRef = collection(db, "chats", chatId, "messages");

  const messageDoc = {
    senderId: currentUser.uid,
    receiverId: selectedUser.uid,
    type,
    text,
    status: payload.status || "sent",
    ...(payload.fileUrl ? { fileUrl: payload.fileUrl } : {}),
    ...(payload.fileName ? { fileName: String(payload.fileName).slice(0, 120) } : {}),
    ...(payload.mimeType ? { mimeType: String(payload.mimeType).slice(0, 120) } : {}),
    ...(Number.isFinite(payload.fileSize) ? { fileSize: payload.fileSize } : {}),
    ...(Number.isFinite(payload.duration) ? { duration: payload.duration } : {}),
    ...(payload.replyTo && payload.replyTo.id ? { replyTo: { id: String(payload.replyTo.id).slice(0, 40), name: String(payload.replyTo.name || "").slice(0, 60), text: String(payload.replyTo.text || "").slice(0, 200) } } : {}),
    createdAt: serverTimestamp(),
  };

  try {
    await addDoc(messagesRef, messageDoc);
  } catch (error) {
    const code = String(error?.code || "").toLowerCase();
    if (!code.includes("permission-denied")) throw error;

    // The security rule reads the email_verified CLAIM from the ID token. A
    // token issued before verification (or before the account flag was
    // corrected) still says false, so a verified account can be refused.
    // Force a refresh, then retry once before giving up.
    await (currentUser || ChatBoxAuth.user())?.getIdToken(true).catch(() => {});
    try {
      await addDoc(messagesRef, messageDoc);
    } catch (retryError) {
      const retryCode = String(retryError?.code || "").toLowerCase();
      if (retryCode.includes("permission-denied")) {
        // Only blame verification when the account really is unverified.
        // Attachments used to trip the size cap and wrongly opened the
        // verify popup for accounts that were already verified.
        const verified = (currentUser || ChatBoxAuth.user())?.emailVerified === true && myProfile.emailVerified !== false;
        const attachment = Boolean(payload.fileUrl);
        if (!verified) {
          throw new Error(
            "your account is not verified for sending yet. Tap Verify to confirm your email, then send again after reloading."
          );
        }
        throw new Error(
          attachment
            ? "that attachment was rejected by the server. Try a smaller photo or file, then send again."
            : "the server rejected that message. Reload the app and try again."
        );
      }
      throw retryError;
    }
  }
}


/* =========================================================
   INSTANT SEND
   The bubble is painted before the network round trip, and the
   friendship document is cached for the session so a send costs
   one write instead of a read + write.
   ========================================================= */

const _friendshipCache = new Map();

async function areFriendsCached(uid1, uid2) {
  const key = friendshipId(uid1, uid2);
  if (_friendshipCache.get(key) === true) return true;
  const ok = await areFriends(uid1, uid2);
  if (ok) _friendshipCache.set(key, true);
  return ok;
}

function appendPendingMessage(text) {
  if (!messagesEl) return null;
  messagesEl.querySelector(".empty")?.remove();

  const row = document.createElement("div");
  row.className = "message-row sent msg-group-start is-pending";
  row.innerHTML =
    '<div class="msg-avatar-slot"></div>' +
    '<div class="msg-body">' +
    '<div class="message sent"><p></p></div>' +
    '<div class="msg-meta"><span class="msg-rel-time"></span>' +
    '<span class="message-ticks single">✓</span></div></div>';
  row.querySelector("p").textContent = text;

  const now = new Date();
  row.querySelector(".msg-rel-time").textContent =
    String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");

  messagesEl.appendChild(row);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  return row;
}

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

/* =========================================================
   GROUP CHAT
   ---------------------------------------------------------
   groups/{groupId}          { name, members[], createdBy, createdAt }
   groups/{groupId}/messages { senderId, senderName, type, text, ... }

   Groups live in their own section of the message list and open in
   the normal chat panel, so reactions-free group threads still feel
   like the rest of the app (same bubbles, same composer).
   ========================================================= */

const groupSheet = document.getElementById("groupSheet");
const groupBody = document.getElementById("groupBody");
const groupNavBtn = document.getElementById("groupNavBtn");
const closeGroupBtn = document.getElementById("closeGroupBtn");

let groupUnsubscribe = null;
let groupMessagesUnsubscribe = null;
let myGroups = [];
let groupThreadGroup = null;
let groupListRenderQueued = false;

/* ── data helpers ─────────────────────────────────────── */

function currentGroupsForSidebar() {
  const term = String(searchUsers?.value || "").trim().toLowerCase().replace(/^@+/, "");
  if (!term) return myGroups;
  return myGroups.filter((group) => String(group.name || "").toLowerCase().includes(term));
}

function groupMemberLabel(group) {
  const count = Array.isArray(group.members) ? group.members.length : 0;
  return count === 1 ? "1 member" : `${count} members`;
}

function groupInitial(name) {
  return String(name || "G").trim().charAt(0).toUpperCase() || "G";
}

/* ── sidebar section ──────────────────────────────────── */

function renderSidebarGroups() {
  if (!userList) return;
  userList.querySelector(".groups-section")?.remove();

  const groups = currentGroupsForSidebar();
  if (!groups.length && !myGroups.length && searchUsers?.value?.trim()) return;

  const section = document.createElement("div");
  section.className = "groups-section";

  const rows = groups
    .map(
      (group) => `
      <div class="user group-row-item${activeGroupId === group.id ? " active" : ""}" data-group-id="${escapeHTML(group.id)}">
        <div class="avatar group-avatar">${group.photoUrl
          ? `<img src="${escapeHTML(group.photoUrl)}" alt="" width="34" height="34" decoding="async">`
          : '<img src="assets/icon-group.svg" alt="" width="26" height="26" decoding="async">'}</div>
        <div class="user-info">
          <strong>${escapeHTML(group.name || "Group")}</strong>
          <small>${escapeHTML(groupMemberLabel(group))}</small>
        </div>
      </div>`
    )
    .join("");

  section.innerHTML = `
    <div class="groups-heading">
      <span>Groups</span>
      <button type="button" class="groups-new-btn" id="groupsNewBtn" title="New group" aria-label="New group">+</button>
    </div>
    ${rows || '<p class="groups-empty">No groups yet</p>'}`;

  userList.appendChild(section);
  section.querySelector("#groupsNewBtn")?.addEventListener("click", openGroupSheet);
  section.querySelectorAll(".group-row-item").forEach((row) => {
    row.addEventListener("click", () => {
      const group = myGroups.find((item) => item.id === row.dataset.groupId);
      if (group) openGroupConversation(group);
    });
  });
}

function scheduleGroupSidebarRender() {
  if (groupListRenderQueued) return;
  groupListRenderQueued = true;
  requestAnimationFrame(() => {
    groupListRenderQueued = false;
    renderSidebarGroups();
  });
}

/* ── opening a group conversation ─────────────────────── */

function openGroupConversation(group) {
  if (!group || !currentUser) return;
  clearGroupTyping();
  activeGroupId = group.id;
  groupThreadGroup = group;
  selectedUser = null;
  closeChatSearch();

  groupMessagesUnsubscribe?.();
  groupMessagesUnsubscribe = null;
  groupTypingUnsub?.();
  groupTypingUnsub = null;
  document.getElementById("typingIndicator")?.classList.add("hidden");
  if (unsubscribeMessages) {
    unsubscribeMessages();
    unsubscribeMessages = null;
  }

  document.body.dataset.chatId = "";
  document.body.classList.add("chat-open", "group-mode");
  document.querySelector(".app")?.classList.add("chat-open");
  emptyChat?.classList.add("hidden");
  chatPanel?.classList.remove("hidden");

  chatName.textContent = group.name || "Group";
  chatAvatar.classList.add("has-photo");
  chatAvatar.innerHTML = group.photoUrl
    ? `<img src="${escapeHTML(group.photoUrl)}" alt="" decoding="async">`
    : '<img src="assets/icon-group.svg" alt="" decoding="async">';
  chatRoleBadge?.classList.add("hidden");
  const statusEl = document.getElementById("chatStatus");
  if (statusEl) statusEl.textContent = groupMemberLabel(group);
  renderSidebarGroups();

  messagesEl.replaceChildren();
  watchGroupTyping(group.id);
  groupMessagesUnsubscribe = onSnapshot(
    query(collection(db, "groups", group.id, "messages"), orderBy("createdAt", "asc"), limit(300)),
    (snapshot) => renderGroupMessages(snapshot, group),
    (error) => {
      console.warn("Group messages unavailable:", error.message);
      const failed = document.createElement("div");
      failed.className = "empty";
      failed.textContent = "Could not load this group: " + error.message;
      messagesEl.replaceChildren(failed);
    }
  );
}

const GROUP_QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "🙏"];
/* The reaction map behind each rendered bubble. Keeping it out of the markup
   avoids embedding JSON (with its quotes) in an HTML attribute. */
const groupReactionCache = new Map();

function groupReactionBar(id, reactions) {
  const mine = reactions[currentUser.uid] || "";
  const chips = Object.entries(reactions)
    .slice(0, 4)
    .map(([uid, emoji]) => `<span class="greaction-chip${uid === currentUser.uid ? " mine" : ""}">${escapeHTML(String(emoji))}</span>`)
    .join("");
  return `<div class="greactions" role="group" aria-label="Reactions">
    ${chips ? `<span class="greaction-summary">${chips}</span>` : ""}
    ${GROUP_QUICK_REACTIONS.map(
      (emoji) => `<button type="button" class="greaction-btn${mine === emoji ? " active" : ""}" data-greact="${emoji}" data-mid="${escapeHTML(id)}" aria-label="React ${emoji}">${emoji}</button>`
    ).join("")}
  </div>`;
}

function renderGroupMessages(snapshot, group) {
  if (!messagesEl) return;
  const wasNearBottom = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 160;
  const buffer = document.createElement("div");
  buffer.className = "messages-inner";

  if (snapshot.empty) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = `Say hello to ${group.name || "the group"}.`;
    messagesEl.replaceChildren(empty);
    return;
  }

  let previousDateKey = "";
  let previousSenderId = null;
  let previousMs = 0;

  snapshot.forEach((item) => {
    const data = item.data() || {};
    const when = data.createdAt?.toDate?.() || new Date();
    const dateKey = when.toDateString();
    if (dateKey !== previousDateKey) {
      const separator = document.createElement("div");
      separator.className = "date-separator";
      separator.innerHTML = `<span>${escapeHTML(String(dateSeparatorLabel(when)).toUpperCase())}</span>`;
      buffer.appendChild(separator);
      previousDateKey = dateKey;
      previousSenderId = null;
      previousMs = 0;
    }

    const isOwn = data.senderId === currentUser.uid;
    const sameGroup = !isOwn && previousSenderId === data.senderId && when.getTime() - previousMs <= 5 * 60 * 1000;
    previousSenderId = data.senderId;
    previousMs = when.getTime();

    const text = String(data.text || "");
    const reactions = data.reactions || {};
    groupReactionCache.set(item.id, reactions);
    const pinned = data.pinned === true;
    const reply = data.replyTo || null;
    const row = document.createElement("div");
    row.className = "message-row " + (isOwn ? "sent" : "received") + (sameGroup ? " msg-continuation" : " msg-group-start");
    row.innerHTML =
      '<div class="msg-avatar-slot"></div><div class="msg-body">' +
      (isOwn || sameGroup ? "" : `<div class="msg-head"><span class="msg-author">${escapeHTML(String(data.senderName || "Member"))}</span></div>`) +
      "</div>";

    const bubble = document.createElement("div");
    bubble.className = "message " + (isOwn ? "sent" : "received");
    bubble.dataset.messageId = item.id;
    bubble.innerHTML = `
      ${pinned ? '<div class="message-pin-badge">📌 Pinned</div>' : ""}
      ${reply && (reply.text || reply.name)
        ? `<div class="reply-quote"><span class="reply-quote-name">${escapeHTML(String(reply.name || ""))}</span><span class="reply-quote-text">${escapeHTML(String(reply.text || "").slice(0, 120))}</span></div>`
        : ""}
      ${data.fileUrl && data.type !== "text" ? "" : `<p>${escapeHTML(text)}</p>`}
      ${typeof attachmentHTML === "function" ? attachmentHTML(data) : ""}
      ${groupReactionBar(item.id, reactions)}
      <div class="gmsg-actions">
        <button type="button" class="gmsg-act" data-greply="${escapeHTML(item.id)}" title="Reply">↩</button>
        <button type="button" class="gmsg-act" data-gpin="${escapeHTML(item.id)}" title="${pinned ? "Unpin" : "Pin"}">📌</button>
        ${isOwn ? `<button type="button" class="gmsg-act" data-gdel="${escapeHTML(item.id)}" title="Delete">🗑</button>` : ""}
      </div>`;
    if (isEmojiOnly(text)) bubble.classList.add("emoji-only");
    /* The pin button reads this class to decide whether it is pinning or
       unpinning; without it every press meant "pin". */
    if (pinned) bubble.classList.add("pinned");

    const meta = document.createElement("div");
    meta.className = "msg-meta";
    meta.innerHTML = `<span class="msg-rel-time">${relativeTimeFromMs(when.getTime())}</span>`;

    const body = row.querySelector(".msg-body");
    body.appendChild(bubble);
    body.appendChild(meta);
    buffer.appendChild(row);
  });

  messagesEl.replaceChildren(buffer);
  if (wasNearBottom) messagesEl.scrollTo({ top: messagesEl.scrollHeight, behavior: "auto" });
}

/* ── group message actions ─────────────────────────────── */

function findGroupMessage(id) {
  return [...messagesEl.querySelectorAll(".message")].find((n) => n.dataset.messageId === id) || null;
}

messagesEl?.addEventListener("click", async (event) => {
  if (!activeGroupId) return;
  const reactBtn = event.target.closest("[data-greact]");
  const replyBtn = event.target.closest("[data-greply]");
  const pinBtn = event.target.closest("[data-gpin]");
  const delBtn = event.target.closest("[data-gdel]");
  if (!reactBtn && !replyBtn && !pinBtn && !delBtn) return;

  const id = (reactBtn || replyBtn || pinBtn || delBtn).dataset.greact
    || (replyBtn && replyBtn.dataset.greply)
    || (pinBtn && pinBtn.dataset.gpin)
    || (delBtn && delBtn.dataset.gdel);
  const messageId = reactBtn?.dataset.mid || replyBtn?.dataset.greply || pinBtn?.dataset.gpin || delBtn?.dataset.gdel;
  const ref = doc(db, "groups", activeGroupId, "messages", messageId);

  try {
    if (reactBtn) {
      const current = reactBtn.classList.contains("active") ? "" : reactBtn.dataset.greact;
      const reactions = { ...(groupReactionCache.get(messageId) || {}) };
      if (!current || reactions[currentUser.uid] === current) delete reactions[currentUser.uid];
      else reactions[currentUser.uid] = current;
      await updateDoc(ref, { reactions });
      return;
    }
    if (replyBtn) {
      const bubble = findGroupMessage(messageId);
      const authorEl = [...messagesEl.querySelectorAll(".message-row")]
        .find((r) => r.querySelector(".message")?.dataset.messageId === messageId)
        ?.querySelector(".msg-author");
      const title = authorEl?.textContent?.trim() || "Member";
      const quote = bubble?.querySelector("p")?.textContent?.trim() || "";
      pendingReply = { id: messageId, name: title, text: quote };
      renderComposerChip({ kind: "reply", title, text: quote });
      messageInput?.focus();
      return;
    }
    if (pinBtn) {
      const bubble = findGroupMessage(messageId);
      const pinnedNow = bubble?.classList.contains("pinned");
      await updateDoc(ref, { pinned: !pinnedNow });
      return;
    }
    if (delBtn) {
      await deleteDoc(ref);
    }
  } catch (error) {
    console.error(error);
    showAppToast("That action failed: " + error.message, "error");
  }
});

/* ── typing indicator ──────────────────────────────────── */

let groupTypingAt = 0;
let groupTypingUnsub = null;

function watchGroupTyping(groupId) {
  groupTypingUnsub?.();
  const label = document.getElementById("typingIndicator");
  groupTypingUnsub = onSnapshot(collection(db, "groups", groupId, "typing"), (snapshot) => {
    if (!label) return;
    const now = Date.now();
    const names = [];
    snapshot.forEach((item) => {
      const data = item.data() || {};
      if (item.id === currentUser.uid) return;
      if (now - Number(data.at || 0) > TYPING_TTL_MS) return;
      names.push(String(data.name || "Someone"));
    });
    if (names.length) {
      label.textContent = `${names.slice(0, 2).join(", ")} ${names.length > 1 ? "are" : "is"} typing…`;
      label.classList.remove("hidden");
    } else {
      label.classList.add("hidden");
    }
  }, () => {});
}

messageInput?.addEventListener("input", () => {
  if (activeGroupId) markGroupTyping();
});

/* Leaving a group or sending into it removes our typing row right away. A row
   nobody comes back to clear is swept by the typing-purge database job. */
function clearGroupTyping() {
  if (!activeGroupId || !currentUser) return;
  // The row is gone, so the throttle must not keep the next keystroke from
  // writing a fresh one.
  groupTypingAt = 0;
  Promise.resolve(deleteDoc(doc(db, "groups", activeGroupId, "typing", currentUser.uid))).catch(() => {});
}

function markGroupTyping() {
  if (!activeGroupId || !currentUser) return;
  const now = Date.now();
  if (now - groupTypingAt < 2500) return;
  groupTypingAt = now;
  setDoc(doc(db, "groups", activeGroupId, "typing", currentUser.uid), {
    name: currentUser.displayName || currentUser.email || "Member",
    at: now,
  }, { merge: true }).catch(() => {});
}

/* Send into the open group. Mirrors createMessage's shape so reactions,
   replies and attachments render the same way in either thread. */
async function createGroupMessage(payload) {
  if (!(currentUser || ChatBoxAuth.user()) || !currentUser || !activeGroupId) throw new Error("No group selected.");
  if (!isTrustedVerified(currentUser || ChatBoxAuth.user())) {
    showAppToast("Your email is not verified, so messaging is locked.", "error");
    throw new Error("Email verification required to send messages.");
  }

  const type = payload.type || "text";
  const text = sanitizeMessage(payload.text || "");
  if (type === "text" && !text) throw new Error("Message cannot be empty.");
  if (payload.fileUrl && String(payload.fileUrl).length > 850000) {
    throw new Error("that attachment is too large to send. Try a smaller photo or file.");
  }

  const messageDoc = {
    senderId: currentUser.uid,
    senderName: currentUser.displayName || currentUser.email || "Member",
    type,
    text,
    status: payload.status || "sent",
    reactions: {},
    pinned: false,
    ...(payload.fileUrl ? { fileUrl: payload.fileUrl } : {}),
    ...(payload.fileName ? { fileName: String(payload.fileName).slice(0, 120) } : {}),
    ...(payload.mimeType ? { mimeType: String(payload.mimeType).slice(0, 120) } : {}),
    ...(Number.isFinite(payload.fileSize) ? { fileSize: payload.fileSize } : {}),
    ...(Number.isFinite(payload.duration) ? { duration: payload.duration } : {}),
    ...(payload.replyTo && payload.replyTo.id
      ? { replyTo: { id: String(payload.replyTo.id).slice(0, 40), name: String(payload.replyTo.name || "").slice(0, 60), text: String(payload.replyTo.text || "").slice(0, 200) } }
      : {}),
    createdAt: serverTimestamp(),
  };

  const messagesRef = collection(db, "groups", activeGroupId, "messages");
  try {
    await addDoc(messagesRef, messageDoc);
  } catch (error) {
    if (!String(error?.code || "").toLowerCase().includes("permission-denied")) throw error;
    // A token minted before verification still carries the old claim.
    await (currentUser || ChatBoxAuth.user())?.getIdToken(true).catch(() => {});
    try {
      await addDoc(messagesRef, messageDoc);
    } catch (retryError) {
      const attachment = Boolean(payload.fileUrl);
      throw new Error(
        attachment
          ? "that attachment was rejected by the server. Try a smaller photo or file, then send again."
          : "the server rejected that message. Reload the app and try again."
      );
    }
  }
  clearGroupTyping();
}

/* Route media through whichever conversation is open. */
function deliverMessage(payload) {
  return activeGroupId ? createGroupMessage(payload) : createMessage(payload);
}

/* ── create-group sheet ───────────────────────────────── */

function openGroupSheet() {
  if (!groupSheet) return;
  groupSheet.classList.add("open");
  groupSheet.setAttribute("aria-hidden", "false");
  renderGroupCreate();
}

function closeGroupSheet() {
  if (!groupSheet) return;
  groupSheet.classList.remove("open");
  groupSheet.setAttribute("aria-hidden", "true");
}

function renderGroupCreate() {
  const friends = (usersCache || []).filter((user) => friendIds.has(user.uid)).slice(0, 80);

  groupBody.innerHTML = `
    <form id="groupCreateForm" class="group-create">
      <label class="group-label">Group name
        <input id="groupNameInput" type="text" maxlength="60" placeholder="Weekend crew" required>
      </label>
      <p class="group-label">Add friends</p>
      <div class="group-friends">
        ${
          friends.length
            ? friends
                .map(
                  (friend) => `
          <label class="group-friend">
            <input type="checkbox" value="${escapeHTML(friend.uid)}">
            <span>${escapeHTML(friend.name || friend.username || "Friend")}</span>
          </label>`
                )
                .join("")
            : '<p class="group-empty">Add some friends first — groups are built from your friend list.</p>'
        }
      </div>
      <div class="group-actions">
        <button type="button" id="cancelGroupBtn" class="group-ghost">Cancel</button>
        <button type="submit" class="group-primary">Create group</button>
      </div>
    </form>`;

  groupBody.querySelector("#cancelGroupBtn").addEventListener("click", closeGroupSheet);
  groupBody.querySelector("#groupCreateForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const name = groupBody.querySelector("#groupNameInput").value.trim();
    const members = [...groupBody.querySelectorAll(".group-friend input:checked")].map((input) => input.value);
    if (!name) return showAppToast("Give the group a name.", "error");
    if (!members.length) return showAppToast("Pick at least one friend.", "error");

    try {
      const ref = await addDoc(collection(db, "groups"), {
        name,
        members: [currentUser.uid, ...members],
        // Whoever creates the group owns it.
        admins: [currentUser.uid],
        photoUrl: "",
        createdBy: currentUser.uid,
        createdAt: serverTimestamp(),
      });
      closeGroupSheet();
      showAppToast("Group created — you are the admin", "success");
      const created = { id: ref.id, name, members: [currentUser.uid, ...members], admins: [currentUser.uid], photoUrl: "", createdBy: currentUser.uid };
      myGroups = [created, ...myGroups.filter((g) => g.id !== ref.id)];
      renderSidebarGroups();
      openGroupConversation(created);
    } catch (error) {
      console.error(error);
      showAppToast("Could not create the group: " + error.message, "error");
    }
  });
}

/* ── listener ─────────────────────────────────────────── */

function startGroupListener() {
  groupUnsubscribe?.();
  groupUnsubscribe = null;
  myGroups = [];
  if (!currentUser) {
    renderSidebarGroups();
    return;
  }

  groupUnsubscribe = onSnapshot(
    query(collection(db, "groups"), where("members", "array-contains", currentUser.uid)),
    (snapshot) => {
      myGroups = snapshot.docs.map((item) => ({ id: item.id, ...(item.data() || {}) }));
      scheduleGroupSidebarRender();

      // Keep the open conversation and the settings sheet in sync with the
      // document, so a rename/kick/photo shows up everywhere immediately.
      const active = myGroups.find((item) => item.id === activeGroupId);
      if (active) {
        groupThreadGroup = active;
        if (chatName) chatName.textContent = active.name || "Group";
        const statusEl = document.getElementById("chatStatus");
        if (statusEl) statusEl.textContent = groupMemberLabel(active);
        if (chatAvatar) {
          chatAvatar.classList.add("has-photo");
          chatAvatar.innerHTML = active.photoUrl
            ? `<img src="${escapeHTML(active.photoUrl)}" alt="" decoding="async">`
            : '<img src="assets/icon-group.svg" alt="" decoding="async">';
        }
        if (groupSheet?.classList.contains("open") && !document.activeElement?.closest("#groupBody")) {
          renderGroupSettings(active);
        }
      } else if (activeGroupId) {
        // Removed from the group (or it was deleted): leave the thread.
        closeGroupSheet();
        if (typeof closeMobileChat === "function") closeMobileChat();
      }
    },
    (error) => console.warn("Groups unavailable:", error.message)
  );
}

groupNavBtn?.addEventListener("click", openGroupSheet);
closeGroupBtn?.addEventListener("click", closeGroupSheet);
groupSheet?.addEventListener("click", (event) => {
  if (event.target === groupSheet) closeGroupSheet();
});

/* =========================================================
   GROUP ADMIN — settings sheet
   ========================================================= */

function isGroupAdmin(group) {
  if (!group || !currentUser) return false;
  const admins = Array.isArray(group.admins) ? group.admins : [];
  return admins.includes(currentUser.uid) || group.createdBy === currentUser.uid;
}

function openGroupSettings(group) {
  if (!group || !groupSheet || !groupBody) return;
  groupSheet.classList.add("open");
  groupSheet.setAttribute("aria-hidden", "false");
  renderGroupSettings(group);
}

function renderGroupSettings(group) {
  const admin = isGroupAdmin(group);
  const members = Array.isArray(group.members) ? group.members : [];
  const admins = Array.isArray(group.admins) ? group.admins : (group.createdBy ? [group.createdBy] : []);

  const rows = members
    .map((uid) => {
      const user = (usersCache || []).find((item) => item.uid === uid) || {};
      const isMe = uid === currentUser.uid;
      const label = isMe
        ? "You"
        : (user.name || user.username || "Member");
      const handle = user.username ? `@${user.username}` : "";
      const isGroupAdminUser = admins.includes(uid) || group.createdBy === uid;
      return `
        <div class="gm-row" data-uid="${escapeHTML(uid)}">
          <div class="avatar gm-avatar">${escapeHTML(firstLetter(label))}</div>
          <div class="gm-info">
            <strong>${escapeHTML(label)}</strong>
            <small>${escapeHTML(handle)}</small>
          </div>
          ${isGroupAdminUser ? '<span class="gm-badge">Admin</span>' : ""}
          ${
            admin && !isMe
              ? `<button type="button" class="gm-kick" data-kick="${escapeHTML(uid)}">Remove</button>`
              : ""
          }
        </div>`;
    })
    .join("");

  groupBody.innerHTML = `
    <div class="gs-hero">
      <label class="gs-photo" title="${admin ? "Change group photo" : "Group photo"}">
        ${
          group.photoUrl
            ? `<img src="${escapeHTML(group.photoUrl)}" alt="">`
            : '<img src="assets/icon-group.svg" alt="">'
        }
        ${admin ? '<span class="gs-photo-hint">Change</span>' : ""}
        ${admin ? '<input id="gsPhotoInput" type="file" accept="image/*" hidden>' : ""}
      </label>
      <p class="gs-sub">${members.length} member${members.length === 1 ? "" : "s"}${admin ? " · You are the admin" : ""}</p>
    </div>

    ${
      admin
        ? `<label class="group-label">Group name
             <input id="gsNameInput" type="text" maxlength="60" value="${escapeHTML(group.name || "")}">
           </label>
           <div class="group-actions">
             <button type="button" class="group-primary" id="gsSaveName">Save name</button>
           </div>`
        : `<p class="gs-name">${escapeHTML(group.name || "Group")}</p>`
    }

    <p class="group-label">Members</p>
    <div class="gm-list">${rows || '<p class="group-empty">No members yet.</p>'}</div>
    ${admin ? "" : '<p class="group-empty">Only a group admin can change these settings.</p>'}
  `;

  groupBody.querySelector("#gsSaveName")?.addEventListener("click", async () => {
    const name = String(groupBody.querySelector("#gsNameInput")?.value || "").trim();
    if (!name) return showAppToast("Give the group a name.", "error");
    try {
      await updateDoc(doc(db, "groups", group.id), { name });
      group.name = name;
      groupThreadGroup = { ...group };
      if (activeGroupId === group.id) chatName.textContent = name;
      myGroups = myGroups.map((item) => (item.id === group.id ? { ...item, name } : item));
      renderSidebarGroups();
      showAppToast("Group name saved", "success");
    } catch (error) {
      console.error(error);
      showAppToast("Could not rename the group: " + error.message, "error");
    }
  });

  groupBody.querySelector("#gsPhotoInput")?.addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const pending = appendPendingMessage?.("Updating group photo…");
    try {
      const compressed = (await compressGroupPhoto(file)) || file;
      const dataUrl = await blobToDataURL(compressed);
      if (dataUrl.length > 190000) throw new Error("That photo is too large — pick a smaller one.");
      await updateDoc(doc(db, "groups", group.id), { photoUrl: dataUrl });
      group.photoUrl = dataUrl;
      groupThreadGroup = { ...group };
      if (activeGroupId === group.id) {
        chatAvatar.innerHTML = `<img src="${escapeHTML(dataUrl)}" alt="" decoding="async">`;
      }
      myGroups = myGroups.map((item) => (item.id === group.id ? { ...item, photoUrl: dataUrl } : item));
      renderSidebarGroups();
      renderGroupSettings(group);
      showAppToast("Group photo updated", "success");
    } catch (error) {
      console.error(error);
      showAppToast("Could not update the photo: " + error.message, "error");
    } finally {
      pending?.remove();
    }
  });

  groupBody.querySelectorAll("[data-kick]").forEach((button) => {
    button.addEventListener("click", async () => {
      const uid = button.dataset.kick;
      const nextMembers = members.filter((id) => id !== uid);
      if (!nextMembers.length) return;
      try {
        await updateDoc(doc(db, "groups", group.id), { members: nextMembers });
        group.members = nextMembers;
        groupThreadGroup = { ...group };
        myGroups = myGroups.map((item) => (item.id === group.id ? { ...item, members: nextMembers } : item));
        renderSidebarGroups();
        renderGroupSettings(group);
        showAppToast("Member removed from the group", "success");
      } catch (error) {
        console.error(error);
        showAppToast("Could not remove that member: " + error.message, "error");
      }
    });
  });
}

/* Square, small, and well under the 200 KB rule cap. */
async function compressGroupPhoto(file) {
  if (!String(file.type || "").startsWith("image/") || typeof createImageBitmap !== "function") return null;
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return null;
  }
  try {
    const size = 320;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d");
    if (!context) return null;
    const scale = Math.max(size / bitmap.width, size / bitmap.height);
    const w = bitmap.width * scale;
    const h = bitmap.height * scale;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, size, size);
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, (size - w) / 2, (size - h) / 2, w, h);
    return await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
  } finally {
    bitmap.close?.();
  }
}

/* The 3-dot menu shows a single entry inside a group. */
document.getElementById("chatMoreMenu")?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-chat-action]");
  if (!button) return;
  if (button.dataset.chatAction !== "group-settings") return;
  event.preventDefault();
  event.stopPropagation();
  const menu = document.getElementById("chatMoreMenu");
  const trigger = document.getElementById("chatMoreBtn");
  menu?.classList.add("hidden");
  trigger?.setAttribute("aria-expanded", "false");
  const group = myGroups.find((item) => item.id === activeGroupId);
  if (group) openGroupSettings(group);
});

/* =========================================================
   HELPERS
   ========================================================= */


function sanitizeMessage(value) {
  const container = document.createElement("div");
  container.textContent = String(value ?? "");

  return container.textContent
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim()
    .slice(0, MAX_MESSAGE_LENGTH);
}

function enforceSendRateLimit() {
  const now = Date.now();
  sendTimestamps = sendTimestamps.filter(
    (timestamp) => now - timestamp < SEND_WINDOW_MS
  );

  if (sendTimestamps.length >= SEND_LIMIT) {
    throw new Error("Too many messages. Please wait a few seconds.");
  }

  sendTimestamps.push(now);
}



if (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("verified") === "1") {
}


if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}

/* =========================================================
   SERVICE REGISTRY — what the split-out modules may call back into.
   Registered once, at the end of this module, so every getter is live.
   ========================================================= */
provideServices({
  getCurrentUser: () => currentUser,
  getSelectedUser: () => selectedUser,
  getUsersCache: () => usersCache,
  getFriendIds: () => friendIds,
  renderUsers,
  scheduleUserListRender,
  updateOnlineCounter,
  updateMessagesNavBadge,
  playMessageSound,
  resolveUserDisplayName,
  conversationId
});
