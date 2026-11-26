/**
 * Imports migration/export/*.json (produced by tools/fb-export.mjs) into Supabase.
 *
 *   node tools/fb-to-supabase.mjs --dry-run     # show what would be written
 *   node tools/fb-to-supabase.mjs               # write
 *
 * Uses the service-role key from migration/.env.local, so RLS is bypassed for
 * the import only; the key never reaches the browser. Every row is upserted on
 * its primary key, so re-running is safe and converges.
 */
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const DRY = process.argv.includes("--dry-run");
const env = readFileSync("migration/.env.local", "utf8");
const pick = (k) => (env.match(new RegExp("^" + k + "=(.*)$", "m")) || [])[1]?.trim() || "";
const SUPABASE_URL = pick("SUPABASE_URL");
const SERVICE_KEY = pick("SUPABASE_SERVICE_ROLE_KEY");
if (!SUPABASE_URL || !SERVICE_KEY) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing");

const docs = JSON.parse(readFileSync("migration/export/firestore.json", "utf8")).docs;

/* ── helpers ─────────────────────────────────────────────────────────── */

const at = (p) => docs[p];
const paths = Object.keys(docs);
const byRoot = (root) => paths.filter((p) => p.split("/").length === 2 && p.startsWith(root + "/"));
const idOf = (p) => p.split("/").pop();

/** Stable uuid for a Firestore document id, so re-imports update the same row. */
function uuidFrom(s) {
  const h = createHash("sha1").update(String(s)).digest("hex");
  return [h.slice(0, 8), h.slice(8, 12), "5" + h.slice(13, 16), ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16) + h.slice(17, 20), h.slice(20, 32)].join("-");
}

const iso = (v) => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};
const str = (v) => (typeof v === "string" ? v.trim() : v == null ? "" : String(v));
const bool = (v) => v === true;
const KINDS = new Set(["text", "image", "file", "voice"]);
const kindOf = (v) => (KINDS.has(String(v)) ? String(v) : "text");

/* ── profiles ────────────────────────────────────────────────────────── */

const users = new Map(byRoot("users").map((p) => [idOf(p), at(p)]));
const publics = new Map(byRoot("publicProfiles").map((p) => [idOf(p), at(p)]));
const privateLogin = new Map(byRoot("privateLogin").map((p) => [idOf(p), at(p)]));
const usernames = new Map(byRoot("usernames").map((p) => [idOf(p), at(p)]));

const usernameByUid = new Map();
for (const [, u] of usernames) if (u.uid && u.username) usernameByUid.set(u.uid, u.username);

const ROLE_BY_USERNAME = { sohaib_op: "owner", syed: "admin", sharjeel7: "admin" };

const allUids = new Set([...users.keys(), ...publics.keys(), ...privateLogin.keys()]);
const profiles = [];
for (const uid of allUids) {
  const u = users.get(uid) || {};
  const p = publics.get(uid) || {};
  const username = str(u.username || p.username || usernameByUid.get(uid) || "").replace(/^@+/, "").toLowerCase();
  const name = str(u.name || p.name || username || "ChatBox user");
  const birthday = /^\d{2}-\d{2}$/.test(str(p.birthday)) ? str(p.birthday) : null;
  profiles.push({
    id: uid,
    legacy_uid: uid,
    username: /^[a-z0-9_]{3,20}$/.test(username) ? username : null,
    name: name || null,
    bio: str(p.bio || ""),
    status: str(p.status || ""),
    birthday,
    photo_url: str(u.photoURL || p.photoURL || "") || null,
    website: str(p.website || "") || null,
    role: ROLE_BY_USERNAME[username] || "member",
    email: str(u.email || privateLogin.get(uid)?.email || "") || null,
    email_verified: bool(u.emailVerified),
    username_changed_at: iso(u.usernameChangedAt || p.usernameChangedAt),
    last_seen: iso(u.lastSeen) || iso(p.lastSeen),
    created_at: iso(u.createdAt || p.createdAt) || new Date().toISOString(),
    blocked: bool(u.blocked),
    suspended: bool(u.suspended),
    banned: bool(u.banned),
    online: bool(u.online || p.online),
    deleted_at: null,
  });
}

/* usernames/ is authoritative. A few users docs still carry a handle that the
   index hands to someone else, so the loser keeps its row and loses the name. */
const seenUsernames = new Map();
for (const p of profiles) {
  if (!p.username) continue;
  const owner = usernameByUid.get(p.id);
  const holderId = seenUsernames.get(p.username);
  if (!holderId) { seenUsernames.set(p.username, p.id); continue; }
  if (owner === p.id) {
    const holder = profiles.find((x) => x.id === holderId);
    if (holder) holder.username = null;
    seenUsernames.set(p.username, p.id);
  } else {
    p.username = null;
  }
}

const known = new Set(profiles.map((p) => p.id));
const skipped = [];
/** Referenced but missing from Firestore (deleted account): keep the row and add a tombstone profile. */
const missing = new Set();
function ensure(uid) {
  const id = str(uid);
  if (id && !known.has(id)) missing.add(id);
}

/* ── friendships ─────────────────────────────────────────────────────── */

const friendships = [];
for (const path of byRoot("friendships")) {
  const f = at(path);
  // Sort with the database's collation, not JS code-unit order: the
  // friendships_order check compares the pair the way Postgres does.
  const pair = [str(f.user1Id), str(f.user2Id)].sort((x, y) => x.localeCompare(y, "en"));
  if (pair[0] === pair[1]) { skipped.push(`friendship ${path} (self-pair)`); continue; }
  pair.forEach(ensure);
  friendships.push({ id: uuidFrom(path), legacy_id: idOf(path), user_a: pair[0], user_b: pair[1], created_at: iso(f.createdAt) || new Date().toISOString() });
}

/* ── friend requests ─────────────────────────────────────────────────── */

const friendRequests = [];
for (const path of byRoot("friendRequests")) {
  const r = at(path);
  const sender = str(r.senderId), receiver = str(r.receiverId);
  if (sender === receiver) { skipped.push(`friendRequest ${path} (self-request)`); continue; }
  ensure(sender); ensure(receiver);
  friendRequests.push({
    id: uuidFrom(path), legacy_id: idOf(path), sender_id: sender, receiver_id: receiver,
    sender_name: str(r.senderName) || null,
    status: ["pending", "accepted", "declined"].includes(r.status) ? r.status : "pending",
    created_at: iso(r.createdAt) || new Date().toISOString(),
  });
}

/* ── groups, members, messages ───────────────────────────────────────── */

const groups = [], groupMembers = [], groupMessages = [];
const groupIdByLegacy = new Map();
for (const path of byRoot("groups")) {
  const g = at(path);
  const legacy = idOf(path);
  ensure(g.createdBy);
  const id = uuidFrom("group:" + legacy);
  groupIdByLegacy.set(legacy, id);
  groups.push({ id, legacy_id: legacy, name: str(g.name) || "Group", created_by: str(g.createdBy), created_at: iso(g.createdAt) || new Date().toISOString() });
  const members = Array.isArray(g.members) ? g.members : [];
  for (const m of new Set([...members, str(g.createdBy)])) {
    if (!m) continue;
    ensure(m);
    groupMembers.push({ group_id: id, user_id: m });
  }
}

for (const path of paths) {
  const parts = path.split("/");
  if (parts.length !== 4 || parts[0] !== "groups" || parts[2] !== "messages") continue;
  const gid = groupIdByLegacy.get(parts[1]);
  const m = at(path);
  if (!gid) { skipped.push(`groupMessage ${path} (orphan group)`); continue; }
  ensure(m.senderId);
  groupMessages.push({
    id: uuidFrom(path), legacy_id: idOf(path), group_id: gid, sender_id: str(m.senderId),
    kind: kindOf(m.type), body: str(m.text ?? m.body ?? ""), attachment: m.attachment || null,
    created_at: iso(m.createdAt) || new Date().toISOString(),
  });
}

/* ── moderation ──────────────────────────────────────────────────────── */

const reports = [];
for (const path of byRoot("reports")) {
  const r = at(path);
  ensure(r.reportedBy); ensure(r.reportedUserId);
  reports.push({
    id: uuidFrom(path), legacy_id: idOf(path), reporter_id: str(r.reportedBy), target_id: str(r.reportedUserId),
    reason: str(r.reason) || "(no reason given)", status: str(r.status) || "open",
    closed_by: known.has(str(r.closedBy)) ? str(r.closedBy) : null,
    closed_at: iso(r.closedAt),
    created_at: iso(r.createdAt) || new Date().toISOString(),
  });
}

const warnings = [];
for (const path of paths) {
  const parts = path.split("/");
  if (parts.length !== 4 || parts[0] !== "users" || parts[2] !== "warnings") continue;
  const w = at(path);
  const userId = parts[1];
  ensure(userId); ensure(w.issuedBy);
  warnings.push({
    id: uuidFrom(path), legacy_id: idOf(path), user_id: userId,
    message: str(w.message).slice(0, 500) || "(no message)",
    reason: str(w.reason).slice(0, 500),
    issued_by: str(w.issuedBy), issued_by_email: str(w.issuedByEmail) || null,
    status: str(w.status) || null,
    read_at: iso(w.readAt),
    created_at: iso(w.issuedAt) || iso(w.createdAt) || new Date().toISOString(),
  });
}

const announcements = [];
for (const path of byRoot("announcements")) {
  const a = at(path);
  ensure(a.createdBy);
  announcements.push({
    id: uuidFrom(path), legacy_id: idOf(path),
    title: str(a.title) || "(untitled)", body: str(a.body),
    status: str(a.status) || "published", target: str(a.target) || "all",
    created_by: str(a.createdBy),
    created_by_email: str(a.createdByEmail) || null,
    created_by_name: str(a.createdByName) || null,
    created_at: iso(a.createdAt) || new Date().toISOString(),
  });
}

const securityLogs = [];
for (const path of byRoot("securityLogs")) {
  const s = at(path);
  securityLogs.push({
    id: uuidFrom(path), legacy_id: idOf(path),
    type: str(s.type) || "unknown",
    uid: str(s.uid) || null,
    detail: str(s.detail),
    page: str(s.page) || null,
    status: str(s.status) || "open",
    handled_by: str(s.handledBy) || null,
    handled_at: iso(s.handledAt),
    created_at: iso(s.createdAt) || new Date().toISOString(),
  });
}

const systemStatus = [];
const statusDoc = docs["systemStatus/current"];
if (statusDoc) {
  systemStatus.push({
    id: "current",
    ok: bool(statusDoc.ok),
    payload: statusDoc,
    updated_by: str(statusDoc.by || statusDoc.updatedByEmail) || null,
    updated_at: iso(statusDoc.updatedAt) || new Date().toISOString(),
  });
}

/* ── write ───────────────────────────────────────────────────────────── */

async function upsert(table, rows, onConflict = "id") {
  if (!rows.length) return { table, rows: 0 };
  const chunks = [];
  for (let i = 0; i < rows.length; i += 400) chunks.push(rows.slice(i, i + 400));
  let written = 0;
  for (const chunk of chunks) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?on_conflict=${onConflict}`, {
      method: "POST",
      headers: {
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify(chunk),
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`${table} -> ${res.status} ${text}`);
    }
    written += chunk.length;
  }
  return { table, rows: written };
}

/* Tombstones keep moderation history and old friendships referentially intact. */
for (const uid of missing) {
  if (known.has(uid)) continue;
  known.add(uid);
  profiles.push({
    id: uid,
    legacy_uid: uid,
    username: null,
    name: "Deleted account",
    bio: "",
    status: "",
    birthday: null,
    photo_url: null,
    website: null,
    role: "member",
    email: null,
    email_verified: false,
    username_changed_at: null,
    last_seen: null,
    created_at: new Date().toISOString(),
    blocked: false,
    suspended: false,
    banned: false,
    online: false,
    deleted_at: new Date().toISOString(),
  });
}

/* Email → legacy uid. Server-only table: the link endpoint uses it to attach a
   Clerk sign-in (which knows the verified email) to the migrated profile row
   (which is keyed by the old Firebase uid). privateLogin holds the real
   addresses; users/*.email fills any gaps. */
const legacyIdentities = [];
{
  const seen = new Set();
  const add = (uid, raw) => {
    const email = String(raw || "").trim().toLowerCase();
    if (!email || seen.has(email)) return;
    seen.add(email);
    legacyIdentities.push({ email, legacy_uid: uid });
  };
  for (const p of byRoot("privateLogin")) add(idOf(p), at(p)?.email);
  for (const p of byRoot("users")) add(idOf(p), at(p)?.email);
}

const plan = [
  ["profiles", profiles],
  ["legacy_identities", legacyIdentities, "email"],
  ["friendships", friendships],
  ["friend_requests", friendRequests],
  ["groups", groups],
  ["group_members", groupMembers, "group_id,user_id"],
  ["group_messages", groupMessages],
  ["reports", reports],
  ["warnings", warnings],
  ["announcements", announcements],
  ["security_logs", securityLogs],
  ["system_status", systemStatus],
];

console.log(`source: ${profiles.length} profiles · ${friendships.length} friendships · ${friendRequests.length} requests · ` +
  `${groups.length} groups / ${groupMembers.length} members / ${groupMessages.length} messages · ${reports.length} reports · ` +
  `${warnings.length} warnings · ${announcements.length} announcements · ${securityLogs.length} security logs · ${systemStatus.length} status`);

if (skipped.length) console.log(`skipped ${skipped.length} rows with missing references:\n  ` + skipped.slice(0, 10).join("\n  "));

if (DRY) {
  console.log("dry run — nothing written");
  process.exit(0);
}

for (const [table, rows, conflict] of plan) {
  const out = await upsert(table, rows, conflict || "id");
  console.log(`  ${out.table.padEnd(16)} ${out.rows} rows`);
}
console.log("import complete");
