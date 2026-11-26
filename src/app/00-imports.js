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

