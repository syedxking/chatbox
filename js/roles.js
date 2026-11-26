/* =========================================================
   ChatBox — roles + profile-photo kit (module 4 of 5)
   Role lives in publicProfiles/{uid}.role so every signed-in user
   can render badges WITHOUT touching private documents.
   Missing role = plain member.
   ========================================================= */

/* Data operations go through js/data.js so this module follows the data flag
   (Firestore on the classic stack, the Supabase facade on the default one). */
import { getDoc, doc, db } from "./data.js";
import { escapeHTML } from "./utils.js";

/* ── Supabase mirror path ───────────────────────────────────
   On the Supabase stack the public mirror is `public_profiles`, a read-only
   view over profiles that exposes no email (the Firebase `publicProfiles`
   collection's replacement). Returns null when the app is still on Firebase,
   so the calls below fall through to the existing Firestore read. */
async function readMirror(uid) {
  if (!(window.CHATBOX_FLAGS && window.CHATBOX_FLAGS.data === "supabase")) return null;
  const auth = window.ChatBoxAuth;
  if (!auth || typeof auth.supabase !== "function" || !auth.usesClerk || !auth.usesClerk()) return null;
  try {
    const sb = await auth.supabase();
    const { data, error } = await sb
      .from("public_profiles")
      .select("role,photo_url")
      .eq("id", uid)
      .maybeSingle();
    if (error) return null;
    return data || {};
  } catch (_) {
    return null;
  }
}

/* ── Caches (mutated in place — imported by copy1.js too) ─── */
export const roleCache = new Map(); // uid → 'owner' | 'admin' | 'member' | ''

/* ── Profile-photo cache (publicProfiles.photoURL) ───────────
   Stored as a small compressed data-URL (≤ ~28KB) so it lives in the
   email-free public mirror — no storage bucket needed on the free plan,
   visible to everyone, everywhere an avatar renders.
------------------------------------------------------------- */
export const photoCache = new Map(); // uid → dataURL | ''

/** Strict photo-URL sanitizer. Only our compressed JPEG data-URLs or https
 *  Google-avatars may render — anything else (esp. data:text/html or values
 *  crafted to break out of the src attribute) returns ''. Blocks stored XSS
 *  via a tampered mirror write, even if the rules regex ever slipped. */
export function safePhotoURL(raw) {
  const url = String(raw || "");
  if (!url) return "";
  if (url.length > 49152) return "";
  if (/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(url)) return url;
  if (/^https:\/\/[a-z0-9.-]+\.googleusercontent\.com\//i.test(url)) return url;
  return "";
}

/** Avatar markup — photo when cached, otherwise the fallback letter. */
export function avatarHTML(uid, initial, cls) {
  const url = safePhotoURL(photoCache.get(uid));
  const label = escapeHTML(initial || "?");
  if (url) return `<div class="avatar ${cls || ""} has-photo"><img src="${escapeHTML(url)}" alt="" loading="lazy" decoding="async" onerror="this.parentElement.classList.remove('has-photo');this.nextElementSibling.style.opacity=''"><span class="avatar-fallback">${label}</span></div>`;
  return `<div class="avatar ${cls || ""}">${label}</div>`;
}

/** Fill `.avatar[data-photo-uid]` containers with cached photos (lazy). */
export function hydrateAvatars(container) {
  const nodes = container?.querySelectorAll(".avatar[data-photo-uid]");
  if (!nodes || !nodes.length) return;
  nodes.forEach((node) => {
    const uid = node.getAttribute("data-photo-uid");
    if (!uid || !photoCache.has(uid)) return;
    const url = photoCache.get(uid);
    if (!url) return;
    if (node.querySelector("img")) return;
    const fallback = node.textContent;
    node.classList.add("has-photo");
    node.innerHTML = `<img src="${escapeHTML(url)}" alt="" loading="lazy" decoding="async" onerror="this.remove()"><span class="avatar-fallback">${escapeHTML(fallback)}</span>`;
  });
}

/** Lookup a photo in the public mirror and cache it. Email never touched. */
export async function lookupPhoto(uid) {
  if (!uid) return "";
  if (photoCache.has(uid)) return photoCache.get(uid);
  const mirror = await readMirror(uid);
  if (mirror) {
    const url = safePhotoURL(mirror.photo_url || "");
    photoCache.set(uid, url);
    return url;
  }
  try {
    const snap = await getDoc(doc(db, "publicProfiles", uid));
    const url = safePhotoURL(snap.exists() ? snap.data()?.photoURL || "" : "");
    photoCache.set(uid, url);
    return url;
  } catch (_) {
    return "";
  }
}

/** Normalize a raw role value: only 'owner' | 'admin' count. */
export function normalizeRole(value) {
  const role = String(value || "").toLowerCase().trim();
  return role === "owner" || role === "admin" ? role : "";
}

/** Badge markup for a role — ONLY real owner/admin seats get a pill. */
export function roleBadgeHTML(role) {
  const r = normalizeRole(role);
  if (!r) return "";
  const label = r === "owner" ? "OWNER" : "ADMIN";
  const title = r === "owner" ? "Owner" : "Administrator";
  return `<span class="role-badge ${r}" title="${title}">${label}</span>`;
}

/** Set a role-badge <span> element (or hide it when the user is a member). */
export function applyRoleBadge(el, role) {
  if (!el) return;
  const r = normalizeRole(role);
  el.classList.remove("owner", "admin");
  if (!r) {
    el.textContent = "";
    el.classList.add("hidden");
    return;
  }
  el.textContent = r.toUpperCase();
  el.classList.add(r);
  el.classList.remove("hidden");
  el.title = r === "owner" ? "Server Owner" : "Administrator";
}

/** Cached publicProfiles role lookup (badges only — never exposes email). */
export async function lookupRole(uid) {
  if (!uid) return "";
  if (roleCache.has(uid)) return roleCache.get(uid);
  const mirror = await readMirror(uid);
  if (mirror) {
    const role = normalizeRole(mirror.role);
    roleCache.set(uid, role);
    return role;
  }
  try {
    const snap = await getDoc(doc(db, "publicProfiles", uid));
    const role = normalizeRole(snap.exists() ? snap.data()?.role : "");
    roleCache.set(uid, role);
    return role;
  } catch (_) {
    return "";
  }
}

/* Migration hook: lets the Supabase port be exercised from the console while
   the rest of the app still renders through Firestore. */
if (typeof window !== "undefined") {
  window.__chatboxRoles = { lookupRole, lookupPhoto, roleCache, photoCache, readMirror };
}

/** Fill every `.role-slot[data-role-uid]` inside a container (lazy, cached).
 *  A slot is painted only from roleCache / the publicProfiles mirror — never
 *  from a local or private role field — so a member can never inherit a badge. */
export function hydrateRoleBadges(container) {
  const slots = container?.querySelectorAll?.(".role-slot[data-role-uid]");
  if (!slots || !slots.length) return;
  const pending = new Set();
  slots.forEach((slot) => {
    const uid = slot.getAttribute("data-role-uid");
    if (!uid) return;
    // Clear first: a re-render must never keep a stale pill.
    slot.innerHTML = "";
    if (roleCache.has(uid)) {
      slot.innerHTML = roleBadgeHTML(roleCache.get(uid));
      return;
    }
    pending.add(uid);
  });
  // Unknown roles: one cached mirror read per uid, then paint only if the live
  // role watcher has not already answered (its value always wins).
  pending.forEach((uid) => {
    void lookupRole(uid).then((role) => {
      const resolved = roleCache.has(uid) ? roleCache.get(uid) : role;
      container
        .querySelectorAll(`.role-slot[data-role-uid="${CSS.escape(uid)}"]`)
        .forEach((slot) => { slot.innerHTML = roleBadgeHTML(resolved); });
    });
  });
}
