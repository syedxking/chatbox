/* =========================================================
   src/social/presence.js — realtime presence, typing, unread
   ---------------------------------------------------------
   Moved out of the core module (wave 1 of the codebase split).

   Everything here is REALTIME, driven by Firebase:
   • Realtime Database `status/{uid}`   → online / last-seen
   • Realtime Database `typing/{uid}`   → "… is typing" bubble
   • Firestore unread sync per friend   → badges + delivered receipts
   • Firestore muted-contacts cache     → silent delivery for muted chats

   The core module (copy1.js) provides app state via the service
   registry (src/core/services.js) because importing it back would
   create a cycle. DOM nodes are looked up lazily here.
   ========================================================= */

/* Presence reads and writes go through js/data.js (Supabase): the profile row
   carries `online` + `last_seen`, and friends watch the public mirror. */
import {
  db,
  collection,
  doc,
  query,
  where,
  onSnapshot,
  updateDoc,
  setDoc,
  deleteDoc,
  getDocs,
  isSupabaseData
} from "../../js/data.js";
import { setStatusElement, escapeHTML, isPresenceFresh, presenceLastSeenMs } from "../../js/utils.js";
import { svc } from "../core/services.js";

/* ── module-local state (moved from the core module) ─────── */

// Realtime Database presence listeners for users in the sidebar.
const presenceUnsubscribers = new Map();
const unreadUnsubscribers = new Map();
let unsubscribeTyping = null;
let presenceHeartbeatTimer = null;
let presenceSweepTimer = null;

// Stale-check interval: flips "online" users offline when their heartbeat
// stops (killed tab, dropped network) without waiting for a DB event.
const PRESENCE_SWEEP_MS = 30000;

/* Idle = no pointer/keyboard activity for 5 minutes. The flag rides along
   with the 45s presence heartbeat so friends see the yellow dot. */
const IDLE_AFTER_MS = 5 * 60 * 1000;
let lastActivityAt = Date.now();
let activityBound = false;

function noteActivity() { lastActivityAt = Date.now(); }
function isIdleNow() { return Date.now() - lastActivityAt >= IDLE_AFTER_MS; }

function bindActivityTracking() {
  if (activityBound || typeof window === "undefined") return;
  activityBound = true;
  ["pointerdown", "keydown", "wheel", "touchstart", "focus"].forEach((eventName) => {
    window.addEventListener(eventName, noteActivity, { passive: true });
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") noteActivity();
  });
}

// Muted contacts: messages still arrive silently — no sound, no receipts churn.
export const mutedUids = new Set();
let mutedCacheLoaded = false;

/* ── shared caches (mutated in place — copy1.js reads these) ── */
export const presenceCache = new Map();   // uid → boolean online
export const presenceDetails = new Map(); // uid → { online, lastSeen }

/* ── element handles (lazy — the module loads with the page) ── */
const el = {
  get typingIndicator() { return document.getElementById("typingIndicator"); },
  get myStatus() { return document.getElementById("myStatus"); },
  get chatStatus() { return document.getElementById("chatStatus"); }
};

/* ── typing ──────────────────────────────────────────────── */

/* Typing is one row per person per room in the `typing` table, reached through
   the facade as chats/{chatId}/typing/{uid}. The row exists only while someone
   is actually typing: stopping (or leaving the room) deletes it, and a row
   older than TYPING_TTL_MS is treated as gone so a tab that dies mid-sentence
   cannot leave someone "typing" forever. A database job sweeps rows that no
   client got to delete (see migration/supabase/21_typing_cleanup.sql). */
export const TYPING_TTL_MS = 6000;
let lastTypingRef = null;

/* Every typing write and delete of this tab goes through one queue, so they
   land in the order they were requested: a delete sent for a stop can no
   longer reach the server after the write from the keystroke that followed
   it. `typingGeneration` records the newest intent — a delete re-checks it
   when its turn comes and steps aside if a fresher setTyping call arrived
   while it waited. */
let typingQueue = Promise.resolve();
let typingGeneration = 0;

function queueTyping(op) {
  typingQueue = typingQueue.then(op, op).catch(() => {});
}

/** Remove a typing row unless a newer typing call has superseded this one. */
function deleteTypingRow(ref, generation) {
  queueTyping(() => (generation === typingGeneration ? deleteDoc(ref) : null));
}

export function setTyping(isTyping) {
  const currentUser = svc().getCurrentUser?.();
  const selectedUser = svc().getSelectedUser?.();
  if (!currentUser || !selectedUser) return;

  const chatId = svc().conversationId(currentUser.uid, selectedUser.uid);
  const ref = doc(db, "chats", chatId, "typing", currentUser.uid);
  const generation = ++typingGeneration;
  lastTypingRef = ref;

  /* Stopping deletes the row outright: the peers ignore anything older than
     TYPING_TTL_MS, so a leftover marker would only give every later read of
     this chat one more row to skip. */
  if (!isTyping) {
    deleteTypingRow(ref, generation);
    return;
  }

  const name = currentUser.displayName || currentUser.username || "Someone";
  const at = Date.now();
  queueTyping(() => setDoc(ref, { name, at }, { merge: true }));
}

export function watchTyping(uid) {
  stopTypingWatcher();
  const currentUser = svc().getCurrentUser?.();
  if (!currentUser || !uid) return;

  const chatId = svc().conversationId(currentUser.uid, uid);
  unsubscribeTyping = onSnapshot(
    collection(db, "chats", chatId, "typing"),
    (snapshot) => {
      const now = Date.now();
      let anyone = false;
      snapshot.forEach((item) => {
        if (item.id === currentUser.uid) return;
        const data = item.data() || {};
        if (now - Number(data.at || 0) > TYPING_TTL_MS) return;
        anyone = true;
      });
      const label = el.typingIndicator;
      if (!label) return;
      if (anyone) {
        label.textContent = "typing…";
        label.classList.remove("hidden");
      } else {
        label.classList.add("hidden");
      }
    },
    (error) => console.warn("Typing unavailable:", error.message || error)
  );
}

/* ── my presence ─────────────────────────────────────────── */

/** Detach the typing watcher and drop our own row (used when a conversation
    closes or another one opens): leaving a room must not leave a "typing…". */
export function stopTypingWatcher() {
  unsubscribeTyping?.();
  unsubscribeTyping = null;
  const ref = lastTypingRef;
  lastTypingRef = null;
  if (ref) deleteTypingRow(ref, ++typingGeneration);
}

/* ── presence writers ────────────────────────────────────────
   Writing presence differs per backend and nothing else does: the idle flag,
   the 45s heartbeat and the status dot are shared, so the two paths cannot
   drift apart. A writer takes the desired online state and resolves once the
   write has landed. */

/* Supabase keeps presence on the profile: `online` + `last_seen`, read by
   friends from the public mirror. There is no idle column there, so the yellow
   dot stays off on this path; online/last_seen still drive the dot and the
   admin panel's stale-heartbeat logic. */
async function supabasePresenceWriter(currentUser) {
  const sb = await window.ChatBoxAuth.supabase();
  return async (online) => {
    const { error } = await sb
      .from("profiles")
      .update({ online, last_seen: new Date().toISOString() })
      .eq("id", currentUser.uid);
    if (error) throw error;
  };
}

function presenceWriter(currentUser) {
  return supabasePresenceWriter(currentUser);
}

export async function setMyPresence(isOnline) {
  const currentUser = svc().getCurrentUser?.();
  if (!currentUser) return;

  window.clearInterval(presenceHeartbeatTimer);
  presenceHeartbeatTimer = null;

  let writePresence;
  try {
    writePresence = await presenceWriter(currentUser);
    if (isOnline) bindActivityTracking();
    await writePresence(isOnline);
  } catch (error) {
    console.warn("Presence sync failed:", error.message || error);
    return;
  }

  setStatusElement(el.myStatus, isOnline, isOnline ? undefined : Date.now());
  if (!isOnline) return;

  // The heartbeat keeps lastSeen fresh while the page stays connected, which
  // is also what lets the admin panel reject stale "online" records.
  presenceHeartbeatTimer = window.setInterval(() => {
    if (!svc().getCurrentUser?.()) return;
    void writePresence(true).catch((error) =>
      console.warn("Presence heartbeat failed:", error.message || error));
  }, 45000);
}

/* ── watching friends ────────────────────────────────────── */

/* One presence shape for both backends: {online, idle, lastSeen}. Online only
   counts while lastSeen is fresh (the owner heartbeats every 45s), so a tab
   that dies before writing "offline" still flips off within that window. */
function applyPresence(uid, { online, idle, lastSeen } = {}) {
  const isOnline = isPresenceFresh({ online: online === true, lastSeen: lastSeen || null });
  const isIdle = isOnline && idle === true;

  presenceCache.set(uid, isOnline);
  presenceDetails.set(uid, { online: isOnline, idle: isIdle, lastSeen: lastSeen || null });

  svc().updateOnlineCounter?.();

  // Keep the read cache in sync with the actual presence.
  const cachedUser = (svc().getUsersCache?.() || []).find((user) => user.uid === uid);
  if (cachedUser) cachedUser.online = isOnline;

  const selectedUser = svc().getSelectedUser?.();
  if (selectedUser && selectedUser.uid === uid) {
    selectedUser.online = isOnline;
    setStatusElement(el.chatStatus, isOnline, lastSeen);
    el.chatStatus?.classList.toggle("idle", isIdle);
  }

  (svc().scheduleUserListRender || svc().renderUsers)?.();
}

export function watchUserPresence(uid) {
  if (!uid || presenceUnsubscribers.has(uid)) return;

  const apply = (data = {}) =>
    applyPresence(uid, { online: data.online, idle: data.idle, lastSeen: data.lastSeen });

  presenceUnsubscribers.set(uid, onSnapshot(
    doc(db, "publicProfiles", uid),
    (snap) => apply(snap.data()),
    (error) => console.warn(`Presence listener error for ${uid}:`, error.message || error)
  ));
}

/**
 * Re-evaluate every cached presence record against its lastSeen. Cheap
 * (no network), runs every 30s while the app is signed in, and only touches
 * the UI for records that actually changed.
 */
export function sweepStalePresence(now = Date.now()) {
  let changed = false;
  for (const [uid, details] of presenceDetails.entries()) {
    const fresh = isPresenceFresh(details, now);
    if (presenceCache.get(uid) === fresh) {
      // Keep the stored flag in sync for callers reading details.online.
      details.online = fresh;
      continue;
    }
    presenceCache.set(uid, fresh);
    details.online = fresh;
    if (!fresh) details.idle = false;
    changed = true;

    const selectedUser = svc().getSelectedUser?.();
    if (selectedUser && selectedUser.uid === uid) {
      selectedUser.online = fresh;
      const statusEl = document.getElementById("chatStatus");
      setStatusElement(statusEl, fresh, details.lastSeen);
      statusEl?.classList.toggle("idle", fresh && details.idle === true);
    }
    const cachedUser = (svc().getUsersCache?.() || []).find((user) => user.uid === uid);
    if (cachedUser) cachedUser.online = fresh;
  }
  if (changed) {
    svc().updateOnlineCounter?.();
    (svc().scheduleUserListRender || svc().renderUsers)?.();
  }
}

export function startPresenceSweep() {
  if (presenceSweepTimer || typeof window === "undefined") return;
  presenceSweepTimer = window.setInterval(() => {
    if (document.visibilityState === "hidden") return;
    sweepStalePresence();
  }, PRESENCE_SWEEP_MS);
}

export function stopPresenceSweep() {
  if (presenceSweepTimer) window.clearInterval(presenceSweepTimer);
  presenceSweepTimer = null;
}

export function stopAllPresenceListeners() {
  for (const unsubscribe of presenceUnsubscribers.values()) {
    unsubscribe();
  }

  presenceUnsubscribers.clear();
  presenceCache.clear();
  presenceDetails.clear();
  for (const unsubscribe of unreadUnsubscribers.values()) unsubscribe();
  unreadUnsubscribers.clear();
  unsubscribeTyping?.();
  unsubscribeTyping = null;
  stopPresenceSweep();
}

export function refreshPresenceListeners() {
  // PERF: only friends are ever rendered in the list, so only friends need a
  // realtime presence listener. Watching the whole user directory multiplied
  // the RTDB listeners (and the free-plan read volume) by every stranger.
  const currentIds = new Set(
    (svc().getUsersCache?.() || [])
      .filter((user) => svc().getFriendIds?.().has(user.uid))
      .map((user) => user.uid)
  );
  // Remove listeners for users no longer in the Firestore list.
  for (const [uid, unsubscribe] of presenceUnsubscribers.entries()) {
    if (!currentIds.has(uid)) {
      unsubscribe();
      presenceUnsubscribers.delete(uid);
      presenceCache.delete(uid);
    }
  }

  for (const [uid, unsubscribe] of unreadUnsubscribers.entries()) {
    if (!currentIds.has(uid)) {
      unsubscribe();
      unreadUnsubscribers.delete(uid);
    }
  }

  startPresenceSweep();

  // Add listeners for all users currently in the list.
  for (const uid of currentIds) {
    watchUserPresence(uid);
    // Only open a chat/messages listener for confirmed friends.
    // Non-friend chat docs don't exist and Firestore rules block the read,
    // which produces the "Missing or insufficient permissions" console warning.
    if (svc().getFriendIds?.().has(uid)) {
      watchUnreadCount(uid);
    }
  }
}

/* ── muted contacts ──────────────────────────────────────── */

export async function ensureMutedCache() {
  const currentUser = svc().getCurrentUser?.();
  if (mutedCacheLoaded || !currentUser) return;
  mutedCacheLoaded = true;
  try {
    const snap = await getDocs(collection(db, "settings", currentUser.uid, "contacts"));
    snap.forEach((d) => { if (d.data()?.muted === true) mutedUids.add(d.id); });
  } catch (_) { /* settings are optional */ }
}

/* ── unread sync (the light listener — one per friend) ───── */

export function watchUnreadCount(uid) {
  const currentUser = svc().getCurrentUser?.();
  if (!currentUser || !uid || unreadUnsubscribers.has(uid)) return;
  void ensureMutedCache();

  const chatId = svc().conversationId(currentUser.uid, uid);
  const messagesRef = collection(db, "chats", chatId, "messages");
  // PERF: only sync unread/unseen messages — not the full conversation.
  // A full-collection snapshot re-downloads every message on every change,
  // which is the heaviest listener in the app on the free plan.
  const unreadQuery = query(
    messagesRef,
    where("receiverId", "==", currentUser.uid),
    where("status", "in", ["sent", "delivered"])
  );
  const unsubscribe = onSnapshot(unreadQuery, (snapshot) => {
    const isMuted = mutedUids.has(uid);
    const unreadCount = snapshot.docs.length;

    snapshot.docs.forEach((item) => {
      const data = item.data();
      if (!isMuted && data.status === "sent") {
        updateDoc(doc(messagesRef, item.id), { status: "delivered" }).catch(() => {});
      }
    });

    const cachedUser = (svc().getUsersCache?.() || []).find((user) => user.uid === uid);
    if (cachedUser) cachedUser.unreadCount = unreadCount;
    (svc().scheduleUserListRender || svc().renderUsers)?.();
    svc().updateMessagesNavBadge?.();
    if (unreadCount > 0 && !isMuted) svc().playMessageSound?.();
  }, (error) => console.warn(`Unread count unavailable for ${uid}:`, error.message));

  unreadUnsubscribers.set(uid, unsubscribe);
}
