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
