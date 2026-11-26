/* =========================================================
   ChatBox — pure utility helpers (module 3 of 5)
   No Firebase, no app state, no side effects — safe for any
   page or module to import.
   ========================================================= */

/** First letter of a name/username, uppercased. Fallback "U". */
export function firstLetter(name = "U") {
  return String(name || "U")
    .trim()
    .charAt(0)
    .toUpperCase() || "U";
}

/** HTML-escape a value via a detached text node (XSS-safe). */
export function escapeHTML(value) {
  const div = document.createElement("div");
  div.textContent = String(value ?? "");
  return div.innerHTML;
}

/** "just now" / "5 min ago" / "2 days ago" from a Firestore Timestamp. */
export function relativeTime(timestamp) {
  if (!timestamp?.toDate) return "sending...";

  const seconds = Math.max(0, Math.floor((Date.now() - timestamp.toDate().getTime()) / 1000));
  if (seconds < 10) return "just now";
  if (seconds < 60) return `${seconds} sec ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

/** "Today" / "Yesterday" / "October 3, 2026" label for message dividers. */
export function dateSeparatorLabel(date) {
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Today";
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return date.toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });
}

/** "Last seen 5 min ago" phrasing from a number or Firestore Timestamp. */
export function lastSeenText(value) {
  if (!value) return "Last seen recently";
  const milliseconds = typeof value === "number"
    ? value
    : value.toDate?.()?.getTime?.() || 0;
  if (!milliseconds) return "Last seen recently";

  const seconds = Math.max(0, Math.floor((Date.now() - milliseconds) / 1000));
  if (seconds < 60) return "Last seen just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `Last seen ${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Last seen ${hours} hr ago`;
  const days = Math.floor(hours / 24);
  return `Last seen ${days} day${days === 1 ? "" : "s"} ago`;
}

/** Toggle a status element between online/offline while keeping its dot. */
export function setStatusElement(element, online, lastSeen) {
  if (!element) return;
  element.classList.toggle("online", online);
  element.classList.toggle("offline", !online);
  const text = online ? "Online" : lastSeenText(lastSeen);
  const dot = element.querySelector(".status-dot");
  if (dot) {
    element.textContent = "";
    element.append(dot);
    element.append(document.createTextNode(text));
  } else {
    element.textContent = text;
  }
}

/**
 * Turn Firebase / Firestore / network errors into human-readable,
 * actionable messages shown on the login screen and in toasts.
 */
export function friendlyError(error) {

  const code =
    error.code || "";


  const errors = {

    "auth/email-already-in-use":
      "This email is already registered.",

    "auth/credential-already-in-use":
      "This email is already linked to another sign-in method. Use your username and password to sign in.",

    "auth/requires-recent-login":
      "For security, sign out and sign in again, then retry this action.",

    "auth/invalid-email":
      "Please enter a valid email.",

    "auth/weak-password":
      "Password must be at least 6 characters.",

    "auth/invalid-credential":
      "Email or password is incorrect.",

    "auth/user-not-found":
      "User account not found.",

    "auth/wrong-password":
      "Incorrect password.",

    "auth/network-request-failed":
      "Network error. Check your internet connection.",

    "auth/unauthorized-domain":
      "This website domain is not allowed for Google sign-in. Add it to the sign-in provider's allowed origins, then try again.",

    "auth/popup-blocked":
      "Your browser blocked the Google popup. Allow popups, or ChatBox will try redirect sign-in.",

    "auth/popup-closed-by-user":
      "Google sign-in was cancelled.",

    "auth/operation-not-allowed":
      "That sign-in method is disabled for this site.",

    "auth/account-exists-with-different-credential":
      "This email already has a password account. Sign in with your username or email and password instead.",

    "auth/too-many-requests":
      "Too many attempts. Please wait a few minutes and try again.",

    "auth/internal-error":
      "Sign-in hit a temporary Google server hiccup. Check your internet connection and try again — if it keeps failing, reset your password below.",

    "auth/user-disabled":
      "This account has been disabled. Contact the administrator.",

    "auth/invalid-credential-new":
      "Email or password is incorrect."

  };


  const rawMsg = String(error?.message || "");
  const lowerRaw = rawMsg.toLowerCase();
  if (lowerRaw.includes("internal") && (lowerRaw.includes("an internal error") || lowerRaw.includes("internalerror"))) {
    return "Temporary sign-in hiccup. Check your connection and try again; if it persists use “Forgot password” or Google sign-in.";
  }
  // Covers both spellings: "...requests from referer..." (Google popup) and
  // auth/requests-from-referer-<origin>-are-blocked (email/password).
  const referrerBlockRe = /referer|referrer/i;
  if (referrerBlockRe.test(rawMsg) || referrerBlockRe.test(code)) {
    return `Sign-in was blocked because this domain (${window.location.origin}) is not in the sign-in provider's allowlist. Add ${window.location.host}/* there and try again.`;
  }

  // Firestore says the same thing whether the rules are missing or the read is
  // genuinely denied, so tell the user which one it is.
  if (
    code === "permission-denied" ||
    code.includes("insufficient-permissions") ||
    rawMsg.toLowerCase().includes("missing or insufficient permissions")
  ) {
    return "Supabase blocked this action. Make sure you are signed in — row-level security only allows changes to your own rows.";
  }

  // Brave Shields, uBlock and similar filters block firestore.googleapis.com,
  // which the SDK reports as an offline client.
  if (
    code === "unavailable" &&
    /offline|network|failed to get document|backend didn/i.test(rawMsg)
  ) {
    return "Could not reach Firestore. A browser shield or ad blocker (Brave Shields, uBlock, AdGuard) is blocking firestore.googleapis.com — allow this site, then retry.";
  }

  return (
    errors[code] ||
    rawMsg ||
    "Something went wrong."
  );

}

/**
 * lastSeen → epoch millis. Accepts a number (RTDB server timestamp), a
 * Firestore Timestamp, a Date or a numeric string.
 */
export function presenceLastSeenMs(value) {
  if (value == null) return 0;
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value === "string") return Number(value) || 0;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (typeof value.toDate === "function") return value.toDate().getTime() || 0;
  if (typeof value.seconds === "number") return value.seconds * 1000;
  return 0;
}

/**
 * A presence record only counts as ONLINE while it is FRESH.
 *
 * `online: true` alone is not proof of life: if a tab is killed, the network
 * drops, or the onDisconnect write never lands, the RTDB keeps the last value
 * forever and the person looks permanently online. The writer heartbeats every
 * 45s, so anything older than PRESENCE_FRESH_MS is stale by definition.
 */
export const PRESENCE_FRESH_MS = 120000;

export function isPresenceFresh(data, now = Date.now(), windowMs = PRESENCE_FRESH_MS) {
  if (!data || data.online !== true) return false;
  const lastSeen = presenceLastSeenMs(data.lastSeen);
  if (!lastSeen) return false;
  return now - lastSeen <= windowMs;
}
