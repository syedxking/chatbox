/* =========================================================
   ChatBox — engagement kit (module)
   Self-contained: badges/achievements, "active this week"
   highlights, announcement + welcome feed in the Updates
   panel, and quick status chips on the profile page.

   No new Firestore fields and no rules changes: everything
   is derived from publicProfiles (public mirror) plus the
   signed-in user's own profile document.
   ========================================================= */

/* Every data operation goes through js/data.js (Supabase); the session is the
   Clerk one on window.ChatBoxAuth. */
import {
  db,
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  orderBy,
  limit,
  where,
  isSupabaseData,
  ChatBoxAuth
} from "./data.js";
import { svc } from "../src/core/services.js";

/** The signed-in user on either stack: the core's adapter on Clerk+Supabase,
    the Firebase user on the classic stack. */
const engageUser = () => svc().getCurrentUser?.() || ChatBoxAuth.user();

const esc = (v) => {
  const d = document.createElement("div");
  d.textContent = String(v ?? "");
  return d.innerHTML;
};

const DAY = 86400000;
const WEEK = 7 * DAY;

/* ── helpers ─────────────────────────────────────────────── */

function toMillis(value) {
  if (!value) return 0;
  if (typeof value === "number") return value;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (value.seconds) return value.seconds * 1000;
  const t = new Date(value).getTime();
  return Number.isNaN(t) ? 0 : t;
}

function relative(ms) {
  if (!ms) return "a while ago";
  const diff = Date.now() - ms;
  if (diff < 60000) return "just now";
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
  if (diff < DAY) return `${Math.floor(diff / 3600000)}h ago`;
  const days = Math.floor(diff / DAY);
  return days === 1 ? "yesterday" : `${days}d ago`;
}

/* ── badge catalogue ─────────────────────────────────────── */

const BADGES = [
  {
    id: "founder",
    icon: "🌱",
    label: "Early member",
    title: "Joined while ChatBox was still young",
    test: (p) => toMillis(p.createdAt) > 0 && toMillis(p.createdAt) < Date.parse("2026-12-01")
  },
  {
    id: "complete",
    icon: "✨",
    label: "Profile complete",
    title: "Name, username and bio filled in",
    test: (p) => Boolean(p.name && p.username && String(p.bio || "").trim())
  },
  {
    id: "photo",
    icon: "🖼️",
    label: "Face on",
    title: "Uploaded a profile photo",
    test: (p) => Boolean(p.hasPhoto)
  },
  {
    id: "status",
    icon: "💬",
    label: "Status setter",
    title: "Shared what they are up to",
    test: (p) => Boolean(String(p.status || "").trim())
  },
  {
    id: "active",
    icon: "🔥",
    label: "Active this week",
    title: "Seen on ChatBox in the last 7 days",
    test: (p) => toMillis(p.lastSeen) > Date.now() - WEEK
  },
  {
    id: "verified",
    icon: "🛡️",
    label: "Verified",
    title: "Email address confirmed",
    test: (p) => p.verified === true
  },
  {
    id: "connected",
    icon: "🤝",
    label: "Connected",
    title: "Has at least one friend on ChatBox",
    test: (p) => Number(p.friendCount || 0) > 0
  }
];

function badgesFor(profile) {
  return BADGES.filter((b) => {
    try { return b.test(profile); } catch { return false; }
  });
}

function badgeStrip(list, compact) {
  if (!list.length) return "";
  if (compact) {
    return `<div class="engage-badges compact" aria-label="Achievements">${list
      .map((b) => `<span class="engage-badge" title="${esc(b.title)}">${b.icon}<span>${esc(b.label)}</span></span>`)
      .join("")}</div>`;
  }
  return `<div class="engage-badges" aria-label="Achievements">${list
    .map((b) => `<span class="engage-badge" title="${esc(b.title)}">${b.icon} ${esc(b.label)}</span>`)
    .join("")}</div>`;
}

/* ── birthdays: friends seen in the next 7 days ─────────── */

function daysUntilBirthday(mmdd) {
  const m = /^(\d{2})-(\d{2})$/.exec(String(mmdd || "").trim());
  if (!m) return null;
  const month = Number(m[1]);
  const day = Number(m[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  let next = new Date(today.getFullYear(), month - 1, day);
  if (next < today) next = new Date(today.getFullYear() + 1, month - 1, day);
  return Math.round((next - today) / DAY);
}

async function loadFriendBirthdays() {
  const user = engageUser();
  if (!user) return [];
  const ids = new Set();
  try {
    const col = collection(db, "friendships");
    const [a, b] = await Promise.all([
      getDocs(query(col, where("user1Id", "==", user.uid))),
      getDocs(query(col, where("user2Id", "==", user.uid)))
    ]);
    a.docs.forEach((d) => { const v = d.data() || {}; if (v.user2Id) ids.add(v.user2Id); });
    b.docs.forEach((d) => { const v = d.data() || {}; if (v.user1Id) ids.add(v.user1Id); });
  } catch (_) { return []; }

  const found = await Promise.all([...ids].slice(0, 60).map(async (uid) => {
    try {
      const snap = await getDoc(doc(db, "publicProfiles", uid));
      if (!snap.exists()) return null;
      const p = snap.data() || {};
      const days = daysUntilBirthday(p.birthday);
      if (days === null || days > 7) return null;
      return { uid, name: p.name || (p.username ? "@" + p.username : "Friend"), days };
    } catch (_) { return null; }
  }));
  return found.filter(Boolean).sort((x, y) => x.days - y.days);
}

/* ── own profile: badges + status chips ─────────────────── */

let myUid = "";
let myBadgesEl = null;

async function loadMyProfile() {
  const user = engageUser();
  if (!user) return null;
  myUid = user.uid;
  const data = { verified: Boolean(user.emailVerified) };
  try {
    const snap = await getDoc(doc(db, "publicProfiles", user.uid));
    if (snap.exists()) Object.assign(data, snap.data());
  } catch (_) { /* mirror may not exist yet */ }
  try {
    const own = await getDoc(doc(db, "users", user.uid));
    if (own.exists()) {
      const v = own.data();
      data.friendCount = Array.isArray(v.friends) ? v.friends.length : data.friendCount;
    }
  } catch (_) { /* private read may be denied mid-session */ }
  data.hasPhoto = Boolean(String(data.photoURL || "").trim());
  return data;
}

async function renderMyBadges() {
  const host = document.querySelector("#profilePage .profile-preview-card");
  if (!host) return;
  if (!myBadgesEl) {
    myBadgesEl = document.createElement("div");
    myBadgesEl.id = "myBadges";
    const anchor = document.getElementById("profilePreviewStatus") || document.getElementById("profilePreviewUsername");
    if (anchor && anchor.parentElement === host) anchor.insertAdjacentElement("afterend", myBadgesEl);
    else host.appendChild(myBadgesEl);
  }
  const profile = await loadMyProfile();
  if (!profile) { myBadgesEl.innerHTML = ""; return; }
  const earned = badgesFor(profile);
  const earnedIds = new Set(earned.map((b) => b.id));
  myBadgesEl.innerHTML =
    `<div class="engage-badges-title">Achievements · ${earned.length}/${BADGES.length}</div>` +
    `<div class="engage-badges">${BADGES.map((b) => {
      const got = earnedIds.has(b.id);
      return `<span class="engage-badge${got ? "" : " locked"}" title="${esc(got ? b.title : "Locked — " + b.title)}">${got ? b.icon : "🔒"} ${esc(b.label)}</span>`;
    }).join("")}</div>` +
    `<p class="engage-muted">${earned.length === BADGES.length
      ? "Every badge unlocked — nice."
      : "Hover a badge to see how it is earned. Badges update by themselves."}</p>`;
}

const QUICK_STATUSES = ["Available", "Gaming 🎮", "Studying 📚", "Busy", "At work", "Listening to music 🎧"];

function installStatusChips() {
  const input = document.getElementById("profileStatusInput");
  if (!input || document.getElementById("statusChips")) return;
  const wrap = document.createElement("div");
  wrap.id = "statusChips";
  wrap.className = "engage-status-chips";
  wrap.innerHTML =
    `<span class="engage-chips-label">Quick status</span>` +
    QUICK_STATUSES.map((s) => `<button type="button" data-status="${esc(s)}">${esc(s)}</button>`).join("");
  input.insertAdjacentElement("afterend", wrap);
  wrap.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-status]");
    if (!btn) return;
    input.value = btn.dataset.status;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.focus();
    document.getElementById("profileSaveBtn")?.classList.add("engage-nudge");
    setTimeout(() => document.getElementById("profileSaveBtn")?.classList.remove("engage-nudge"), 900);
  });
}

/* ── public profile: badges for the viewed user ─────────── */

async function renderPublicBadges() {
  const modal = document.getElementById("publicProfileModal");
  if (!modal || modal.classList.contains("hidden")) return;
  const titleEl = modal.querySelector(".public-profile-title");
  if (!titleEl) return;
  let host = modal.querySelector(".engage-public-badges");
  if (!host) {
    host = document.createElement("div");
    host.className = "engage-public-badges";
    titleEl.insertAdjacentElement("afterend", host);
  }
  const raw = String(document.getElementById("ppUsername")?.textContent || "").replace(/^@+/, "").trim().toLowerCase();
  if (!raw || raw === "chatbox profile") { host.innerHTML = ""; return; }
  try {
    const claim = await getDoc(doc(db, "usernames", raw));
    const uid = claim.exists() ? String(claim.data()?.uid || "") : "";
    if (!uid) { host.innerHTML = ""; return; }
    const snap = await getDoc(doc(db, "publicProfiles", uid));
    if (!snap.exists()) { host.innerHTML = ""; return; }
    const p = { ...snap.data(), hasPhoto: Boolean(String(snap.data()?.photoURL || "").trim()) };
    host.innerHTML = badgeStrip(badgesFor(p), true);
  } catch (_) {
    host.innerHTML = "";
  }
}

/* ── updates panel: announcements, welcome, weekly actives ─ */

let feedSeq = 0;

async function renderUpdatesFeed() {
  const panel = document.getElementById("updatesPanel");
  if (!panel) return;
  const seq = ++feedSeq;
  let host = document.getElementById("cbEngageUpdates");
  if (!host) {
    host = document.createElement("div");
    host.id = "cbEngageUpdates";
    host.className = "engage-updates";
    panel.appendChild(host);
  }

  const user = engageUser();
  const blocks = [];

  // Welcome for brand-new accounts.
  try {
    const created = user?.metadata?.creationTime ? new Date(user.metadata.creationTime).getTime() : 0;
    if (created && Date.now() - created < WEEK) {
      const name = String(user.displayName || "").split(" ")[0] || "there";
      blocks.push(`
        <section class="engage-card welcome">
          <h3>Welcome, ${esc(name)} 👋</h3>
          <p>Claim your handle, upload a photo and set a status — three quick steps unlock your first achievements.</p>
          <button type="button" class="engage-cta" data-open-profile>Finish my profile</button>
        </section>`);
    }
  } catch (_) {}

  // Friends' birthdays in the next 7 days.
  try {
    const birthdays = await loadFriendBirthdays();
    if (seq !== feedSeq) return;
    if (birthdays.length) {
      blocks.push(`
        <section class="engage-card birthday">
          <h3>🎂 Birthdays this week</h3>
          <ul class="engage-bdays">
            ${birthdays.map((b) => `
              <li>
                <span class="engage-bday-name">${esc(b.name)}</span>
                <strong>${b.days === 0 ? "Today 🎉" : b.days === 1 ? "Tomorrow" : `in ${b.days} days`}</strong>
              </li>`).join("")}
          </ul>
          <p class="engage-muted">Send them a message — birthdays only show month and day.</p>
        </section>`);
    }
  } catch (_) {}

  // Announcements from the admin panel.
  try {
    const snap = await getDocs(query(collection(db, "announcements"), orderBy("createdAt", "desc"), limit(3)));
    if (seq !== feedSeq) return;
    const items = snap.docs
      .map((d) => d.data())
      .filter((a) => (a.status || "published") === "published");
    if (items.length) {
      blocks.push(`
        <section class="engage-card">
          <h3>📣 Announcements</h3>
          ${items.map((a) => `
            <article class="engage-announcement">
              <strong>${esc(a.title || "Update")}</strong>
              <p>${esc(String(a.body || "").slice(0, 220))}</p>
              <small>${esc(a.createdByName || a.createdByEmail || "Admin")}</small>
            </article>`).join("")}
        </section>`);
    }
  } catch (_) {}

  // Weekly activity highlight.
  try {
    const snap = await getDocs(query(collection(db, "publicProfiles"), orderBy("lastSeen", "desc"), limit(20)));
    if (seq !== feedSeq) return;
    const week = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((p) => toMillis(p.lastSeen) > Date.now() - WEEK);
    if (week.length) {
      const medals = ["🥇", "🥈", "🥉"];
      blocks.push(`
        <section class="engage-card">
          <h3>🔥 Most active this week</h3>
          <ol class="engage-leaderboard">
            ${week.slice(0, 5).map((p, i) => `
              <li>
                <span class="engage-rank">${medals[i] || i + 1}</span>
                <span class="engage-who">${esc(p.username ? "@" + p.username : (p.name || "Member"))}</span>
                <span class="engage-when">${esc(relative(toMillis(p.lastSeen)))}</span>
              </li>`).join("")}
          </ol>
          <p class="engage-muted">${week.length} member${week.length === 1 ? "" : "s"} active in the last 7 days. Say hi!</p>
        </section>`);
    }
  } catch (_) {}

  if (seq !== feedSeq) return;
  host.innerHTML = blocks.join("") || `<p class="engage-muted">No highlights yet — check back after your first week.</p>`;
}

/* ── styles ─────────────────────────────────────────────── */


/* ── wiring ─────────────────────────────────────────────── */

function wire() {
  installStatusChips();

  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-open-profile]")) {
      document.getElementById("profileNavBtn")?.click();
    }
  });

  // Refresh badges when the profile page is opened or saved.
  const profilePage = document.getElementById("profilePage");
  if (profilePage) {
    new MutationObserver(() => {
      if (!profilePage.classList.contains("hidden")) renderMyBadges();
    }).observe(profilePage, { attributes: true, attributeFilter: ["class"] });
  }
  document.getElementById("profileSaveBtn")?.addEventListener("click", () => {
    setTimeout(() => renderMyBadges(), 900);
  });

  // Badges on the public profile card when it opens.
  const publicModal = document.getElementById("publicProfileModal");
  if (publicModal) {
    new MutationObserver(() => {
      if (!publicModal.classList.contains("hidden")) renderPublicBadges();
    }).observe(publicModal, { attributes: true, attributeFilter: ["class"] });
  }

  // Feed refreshes when the Updates panel opens.
  const updates = document.getElementById("updatesPanel");
  if (updates) {
    new MutationObserver(() => {
      if (!updates.classList.contains("hidden")) renderUpdatesFeed();
    }).observe(updates, { attributes: true, attributeFilter: ["class"] });
  }
}

let started = false;

function startSession() {
  if (started) { renderUpdatesFeed(); return; }
  started = true;
  const user = engageUser();
  myUid = user ? user.uid : null;
  wire();
  renderMyBadges();
  renderUpdatesFeed();
}

/* The core registers its continuation on the same ready() promise first, so by
   the time this runs its user adapter exists. */
Promise.resolve(window.ChatBoxAuth && window.ChatBoxAuth.ready && window.ChatBoxAuth.ready())
  .then(function () { if (engageUser()) startSession(); })
  .catch(function () {});
