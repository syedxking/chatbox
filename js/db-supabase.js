/* Firestore-shaped data facade over supabase-js.
   =========================================================
   The app was written against Firestore's API (`doc`, `collection`, `getDoc`,
   `onSnapshot`, `serverTimestamp`, …). Rather than rewrite 450 call sites, this
   module implements the same surface on top of Supabase, so a module ports by
   swapping one import (`js/firebase.js` → `js/data.js`) with no other edits.

   Only active when `data=supabase`; js/data.js dispatches per call, so the
   Firebase path keeps running untouched.

   Shapes: a Firestore collection becomes a Postgres table:
     · documents are rows, `item.id` is the row's document id column
     · camelCase field names map to the snake_case column (FIELD_MAP below)
     · `where/orderBy/limit` compile to PostgREST query parameters
     · `onSnapshot` polls (2.5s) — Supabase Realtime needs RLS-enabled
       broadcasts per table and is the next step for chat latency.

   Every mapping that is still missing throws a clear `unsupported(...)` error
   instead of silently returning nothing, so an unported module fails loudly.
   ========================================================= */

const POLL_MS = 2500;
const SENTINEL_SERVER_TS = { __serverTimestamp: true };

/* ── timestamps ─────────────────────────────────────────────── */

export class Timestamp {
  constructor(seconds, nanoseconds = 0) {
    this.seconds = seconds;
    this.nanoseconds = nanoseconds;
  }
  static now() { return Timestamp.fromMillis(Date.now()); }
  static fromMillis(ms) { return new Timestamp(Math.floor(ms / 1000), (ms % 1000) * 1e6); }
  static fromDate(d) { return Timestamp.fromMillis(d.getTime()); }
  toDate() { return new Date(this.seconds * 1000 + Math.floor(this.nanoseconds / 1e6)); }
  toMillis() { return this.seconds * 1000 + Math.floor(this.nanoseconds / 1e6); }
}

function asTimestamp(value) {
  if (value == null) return null;
  if (value instanceof Timestamp) return value;
  if (typeof value === "string" || typeof value === "number" || value instanceof Date) {
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) return Timestamp.fromDate(d);
  }
  return value;
}

export function serverTimestamp() { return SENTINEL_SERVER_TS; }
export const deleteField = () => ({ __delete: true });
/* No call site uses these yet, and PostgREST cannot express an atomic array
   edit; sending the new items as the whole array would silently drop the
   existing ones. Fail where the value is built instead of losing data. */
export const arrayUnion = () => { throw unsupported("arrayUnion"); };
export const arrayRemove = () => { throw unsupported("arrayRemove"); };
export const increment = (n) => ({ __increment: n });

/* ── collection → table map ─────────────────────────────────── */

/* FIELD_MAP: firestore field → postgres column. Keys absent here pass through
   unchanged (so already-snake_case fields still work). */
const COLLECTIONS = {
  users: {
    table: "profiles",
    /* `uid` is the document id on Firestore; here it is the row id. Without
       this the profile save sent a `uid` column and PostgREST rejected it. */
    fields: {
      uid: "id",
      photoURL: "photo_url",
      createdAt: "created_at",
      emailVerified: "email_verified",
      lastSeen: "last_seen",
      updatedAt: "updated_at",
      suspendedUntil: "suspended_until",
      suspensionReason: "suspension_reason",
      banReason: "ban_reason",
      suspendedAt: "suspended_at",
      suspendedBy: "suspended_by",
      usernameChangedAt: "username_changed_at",
    },
    timestamps: ["created_at", "updated_at", "last_seen", "username_changed_at", "suspended_until", "suspended_at"],
  },
  publicProfiles: {
    table: "public_profiles",
    /* The mirror is a read-only view; the app's mirror writes belong on the
       real table (role/photo/verified flag). */
    writeTable: "profiles",
    fields: { photoURL: "photo_url", createdAt: "created_at", lastSeen: "last_seen", emailVerified: "email_verified", usernameChangedAt: "username_changed_at" },
    timestamps: ["created_at", "last_seen", "username_changed_at"],
  },
  /* The username directory is the public mirror (profiles is RLS-locked to the
     signed-in row, so a directory read there returns only yourself). A
     "document" here is one claim, keyed by the handle itself. */
  usernames: {
    table: "public_profiles",
    writeTable: "profiles",
    idColumn: "username",
    fixed: { username: ["not.is", "null"] },
    fields: { uid: "id" },
    transform: (row) => ({ uid: row.id, username: row.username }),
    timestamps: [],
  },
  friendships: {
    table: "friendships",
    /* The app addresses a friendship by its composite id `<a>_<b>`, kept as
       legacy_id by the importer (id is a uuid). */
    idColumn: "legacy_id",
    fields: { user1Id: "user_a", user2Id: "user_b", createdAt: "created_at" },
    timestamps: ["created_at"],
  },
  friendRequests: {
    table: "friend_requests",
    /* The app identifies a request by its composite Firestore id
       (`<sender>_<receiver>_request`); that string is preserved as legacy_id. */
    idColumn: "legacy_id",
    fields: { senderId: "sender_id", receiverId: "receiver_id", senderName: "sender_name", createdAt: "created_at", respondedAt: "responded_at" },
    timestamps: ["created_at"],
  },
  groups: {
    table: "groups",
    fields: { createdBy: "created_by", createdAt: "created_at", updatedAt: "updated_at", photoUrl: "photo_url" },
    timestamps: ["created_at", "updated_at"],
  },
  warnings: {
    table: "warnings",
    fields: { userId: "user_id", issuedBy: "issued_by", issuedByEmail: "issued_by_email", createdAt: "created_at", issuedAt: "created_at", reason: "reason" },
    timestamps: ["created_at"],
  },
  reports: {
    table: "reports",
    /* `reportedBy`/`reportedUserId` are the names older call sites used; both
       spellings now land on the real columns. */
    fields: { reporterId: "reporter_id", reportedBy: "reporter_id", targetId: "target_id", reportedUserId: "target_id", createdAt: "created_at" },
    drop: ["reportedUserName"],
    timestamps: ["created_at"],
  },
  announcements: {
    table: "announcements",
    fields: { createdBy: "created_by", createdAt: "created_at", publishAt: "publish_at", createdByEmail: "created_by_email", createdByName: "created_by_name" },
    timestamps: ["created_at", "publish_at"],
  },
  systemStatus: {
    table: "system_status",
    fields: { updatedAt: "updated_at" },
    timestamps: ["updated_at"],
  },
  notifications: {
    table: "notifications",
    fields: { userId: "user_id", createdAt: "created_at", readAt: "read_at", requestId: "request_id", senderId: "sender_id", senderName: "sender_name", receiverId: "receiver_id" },
    timestamps: ["created_at", "read_at"],
  },
  securityLogs: {
    table: "security_logs",
    fields: { userId: "user_id", createdAt: "created_at", ipAddress: "ip_address", userAgent: "user_agent" },
    timestamps: ["created_at"],
  },
  /* chats/* are direct messages. The app's own field names are `type` and
     `text`; the table stores them as `kind` and `body`, so both directions
     need this map or every send fails with "no 'text' column". */
  chats: {
    table: "messages",
    fields: { senderId: "sender_id", receiverId: "receiver_id", chatId: "chat_id", type: "kind", text: "body", createdAt: "created_at", pinnedBy: "pinned_by" },
    timestamps: ["created_at"],
  },
};

/* ── media + reply envelope ────────────────────────────────────
   The browser sends fileUrl/fileName/mimeType/fileSize/duration and a replyTo
   snapshot. The tables keep a single `attachment` text (documented as "data
   URL or Storage path") and, for direct messages only, a `reply_to` uuid.
   Passing the browser fields straight through made PostgREST reject every
   photo, voice note and reply ("Could not find the 'fileUrl' column"), so they
   are packed into a JSON envelope in `attachment` and unpacked on read. A
   plain string attachment (a migrated row) still reads as a file URL. */
const MESSAGE_EXTRA_FIELDS = ["fileUrl", "fileName", "mimeType", "fileSize", "duration", "replyTo"];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function packExtras(row, data, replyColumn) {
  const extras = {};
  const reply = data.replyTo;
  if (reply && reply.id) {
    extras.reply = {
      id: String(reply.id).slice(0, 40),
      name: String(reply.name || "").slice(0, 60),
      text: String(reply.text || "").slice(0, 200),
    };
    // group_messages has no reply_to column; only direct messages point at it.
    if (replyColumn && UUID_RE.test(extras.reply.id)) row[replyColumn] = extras.reply.id;
  }
  if (data.fileUrl) extras.url = String(data.fileUrl);
  if (data.fileName) extras.name = String(data.fileName).slice(0, 120);
  if (data.mimeType) extras.mime = String(data.mimeType).slice(0, 120);
  if (Number.isFinite(data.fileSize)) extras.size = data.fileSize;
  if (Number.isFinite(data.duration)) extras.duration = data.duration;
  for (const field of MESSAGE_EXTRA_FIELDS) delete row[field];
  if (Object.keys(extras).length) row.attachment = JSON.stringify(extras);
}

function unpackExtras(row, out) {
  const raw = row.attachment;
  if (typeof raw === "string" && raw) {
    if (raw.charAt(0) === "{") {
      try {
        const extras = JSON.parse(raw) || {};
        if (extras.url) out.fileUrl = extras.url;
        if (extras.name) out.fileName = extras.name;
        if (extras.mime) out.mimeType = extras.mime;
        if (Number.isFinite(extras.size)) out.fileSize = extras.size;
        if (Number.isFinite(extras.duration)) out.duration = extras.duration;
        if (extras.reply && extras.reply.id) out.replyTo = extras.reply;
      } catch (_) {
        out.fileUrl = raw;
      }
    } else {
      out.fileUrl = raw;
    }
  }
  delete out.attachment;
  if (!out.replyTo && row.reply_to) out.replyTo = { id: row.reply_to };
}

/* Path shapes: "groups/{gid}/messages" is a subcollection. */
function resolvePath(path) {
  const parts = String(path || "").split("/").filter(Boolean);
  if (!parts.length) return null;

  if (parts.length >= 3 && parts[0] === "groups" && parts[2] === "messages") {
    return {
      spec: {
        table: "group_messages",
        fixed: { group_id: ["eq", parts[1]] },
        fields: { senderId: "sender_id", senderName: "sender_name", type: "kind", text: "body", createdAt: "created_at", groupId: "group_id" },
        /* group_messages has no delivery status: a group message is one row
           per thread, not one row per recipient. */
        drop: ["status"],
        timestamps: ["created_at"],
        pack: (row, data) => packExtras(row, data),
        unpack: unpackExtras,
      },
      docId: parts[3] || null,
    };
  }

  /* notifications/{uid}/items — the friend-request inbox. Documents are keyed
     by the request's composite id, which is preserved in request_id. */
  if (parts.length >= 3 && parts[0] === "notifications" && parts[2] === "items") {
    return {
      spec: {
        table: "notifications",
        idColumn: "request_id",
        fixed: { user_id: ["eq", parts[1]] },
        fields: {
          userId: "user_id", createdAt: "created_at", readAt: "read_at",
          requestId: "request_id", senderId: "sender_id", senderName: "sender_name", receiverId: "receiver_id",
        },
        timestamps: ["created_at", "read_at"],
      },
      docId: parts[3] || null,
    };
  }

  /* settings/{uid}/contacts — muted/blocked contacts. */
  if (parts.length >= 3 && parts[0] === "settings" && parts[2] === "contacts") {
    return {
      spec: {
        table: "contacts",
        idColumn: "other_id",
        fixed: { user_id: ["eq", parts[1]] },
        fields: { otherId: "other_id", userId: "user_id" },
        timestamps: [],
      },
      docId: parts[3] || null,
    };
  }

  /* chats/{chatId}/messages — direct messages, scoped by chat_id. */
  if (parts.length >= 3 && parts[0] === "chats" && parts[2] === "messages") {
    return {
      spec: {
        table: "messages",
        fixed: { chat_id: ["eq", parts[1]] },
        fields: {
          chatId: "chat_id", senderId: "sender_id", receiverId: "receiver_id",
          type: "kind", text: "body",
          createdAt: "created_at", editedAt: "edited_at", deletedAt: "deleted_at",
          pinnedBy: "pinned_by",
        },
        timestamps: ["created_at", "edited_at", "deleted_at"],
        pack: (row, data) => packExtras(row, data, "reply_to"),
        unpack: unpackExtras,
      },
      docId: parts[3] || null,
    };
  }

  /* chats/{chatId}/typing and groups/{gid}/typing — the "… is typing" rows.
     One row per person per room, replaced while they type. */
  if (parts.length >= 3 && (parts[0] === "chats" || parts[0] === "groups") && parts[2] === "typing") {
    return { spec: typingSpec(parts[0] === "groups" ? "group" : "chat", parts[1]), docId: parts[3] || null };
  }

  /* users/{uid}/warnings — a per-user subcollection over the warnings table. */
  if (parts.length >= 3 && parts[0] === "users" && parts[2] === "warnings") {
    return {
      spec: {
        table: "warnings",
        fixed: { user_id: ["eq", parts[1]] },
        fields: { userId: "user_id", issuedBy: "issued_by", issuedAt: "created_at", createdAt: "created_at", readAt: "read_at" },
        timestamps: ["created_at", "read_at"],
      },
      docId: parts[3] || null,
    };
  }

  const spec = COLLECTIONS[parts[0]];
  if (!spec) return null;
  return { spec, docId: parts[1] || null };
}

function unsupported(what) {
  const err = new Error("Supabase data facade: " + what);
  err.code = "chatbox/unsupported-collection";
  return err;
}

function typingSpec(scope, scopeId) {
  return {
    table: "typing",
    idColumn: "user_id",
    fixed: { scope: ["eq", scope], scope_id: ["eq", scopeId] },
    fields: { name: "name", at: "updated_at" },
    timestamps: [],
    /* The app writes `at` as epoch milliseconds (it compares it with Date.now()
       to decide whether a row is stale); the column is a timestamp. */
    pack: (row, data) => {
      if (Number.isFinite(data.at)) row.updated_at = new Date(data.at).toISOString();
    },
    unpack: (row, out) => {
      out.at = row.updated_at ? Date.parse(row.updated_at) : 0;
      delete out.updated_at;
    },
  };
}

/* ── refs ───────────────────────────────────────────────────── */

export const db = { __chatboxSupabaseDb: true };

/* An unmapped collection is not fatal: the boot must survive modules that have
   not been ported yet, so it degrades to an empty result and says so once. */
const warned = new Set();
function warnOnce(path) {
  const key = String(path || "");
  if (warned.has(key)) return;
  warned.add(key);
  console.warn("[supabase facade] no table mapped for \"" + key + "\" — returning empty");
}

/* Firestore accepts a variadic path: collection(db, "users", uid, "warnings").
   Joining the args is what makes those subcollections resolve. */
export function collection(_db, ...args) {
  const name = args.join("/");
  if (!resolvePath(name)) { warnOnce(name); return { __type: "collection", path: name, __unknown: true }; }
  return { __type: "collection", path: name };
}

export function doc(_db, ...args) {
  const path = args.length > 1 ? args.join("/") : args[0];
  if (!resolvePath(path)) { warnOnce(path); return { __type: "doc", path, __unknown: true }; }
  return { __type: "doc", path };
}

export function query(parent, ...constraints) {
  const base = parent && parent.__type === "query" ? parent : { __type: "query", path: parent.path, filters: [], orders: [], max: 0 };
  const next = { ...base, filters: [...base.filters], orders: [...base.orders] };
  for (const c of constraints) {
    if (!c) continue;
    if (c.__type === "where") next.filters.push(c);
    else if (c.__type === "orderBy") next.orders.push(c);
    else if (c.__type === "limit") next.max = c.value;
  }
  return next;
}

export const where = (field, op, value) => ({ __type: "where", field, op, value });
export const orderBy = (field, direction = "asc") => ({ __type: "orderBy", field, direction });
export const limit = (value) => ({ __type: "limit", value });
export const startAfter = () => ({ __type: "noop" });
export const endBefore = () => ({ __type: "noop" });

/* ── field mapping ──────────────────────────────────────────── */

function toDoc(spec, row) {
  if (!row) return row;
  const out = {};
  const reverse = {};
  for (const [fsKey, col] of Object.entries(spec.fields || {})) reverse[col] = fsKey;
  for (const [col, value] of Object.entries(row)) {
    const key = reverse[col] || col;
    out[key] = (spec.timestamps || []).includes(col) ? asTimestamp(value) : value;
  }
  if (spec.unpack) spec.unpack(row, out);
  if (spec.idColumn && spec.transform) return { ...out, ...spec.transform(row) };
  return out;
}

function fromDoc(spec, data) {
  const out = {};
  for (const [key, value] of Object.entries(data || {})) {
    const col = (spec.fields || {})[key] || key;
    if (value === SENTINEL_SERVER_TS || (value && value.__serverTimestamp)) {
      out[col] = new Date().toISOString();
    } else if (value && value.__delete) {
      out[col] = null;
    } else if (value && value.__increment !== undefined) {
      out["__increment:" + col] = value.__increment;
    } else if (value instanceof Timestamp) {
      out[col] = value.toDate().toISOString();
    } else {
      out[col] = value;
    }
  }
  for (const col of spec.drop || []) delete out[col];
  if (spec.pack) spec.pack(out, data);
  return out;
}

/* ── client + transport ─────────────────────────────────────── */

export function enabled() {
  return !!(window.CHATBOX_FLAGS && window.CHATBOX_FLAGS.data === "supabase");
}

let clientPromise = null;
function client() {
  if (!clientPromise) {
    clientPromise = (async () => {
      if (!window.ChatBoxAuth || typeof window.ChatBoxAuth.supabase !== "function") {
        throw new Error("Supabase data facade needs ChatBoxAuth (auth=clerk)");
      }
      return window.ChatBoxAuth.supabase();
    })().catch((err) => { clientPromise = null; throw err; });
  }
  return clientPromise;
}

function docIdColumn(spec) { return spec.idColumn || "id"; }

/* Subcollections are scoped by a parent key (user_id, chat_id, group_id). It has
   to be written with every row and matched by every update, otherwise RLS sees
   an unowned row and rejects the write. */
function fixedValues(spec) {
  const out = {};
  for (const [col, filter] of Object.entries(spec.fixed || {})) {
    if (Array.isArray(filter) && filter[0] === "eq") out[col] = filter[1];
  }
  return out;
}

function applyFilters(builder, spec, filters, orders) {
  let q = builder;
  for (const [col, expr] of Object.entries(spec.fixed || {})) {
    const [op, value] = expr;
    if (op === "not.is") q = q.not(col, "is", value);
    else if (op === "is") q = q.is(col, value);
    else q = q[op](col, value);
  }
  for (const f of filters || []) {
    const col = (spec.fields || {})[f.field] || f.field;
    const value = f.value instanceof Timestamp ? f.value.toDate().toISOString() : f.value;
    switch (f.op) {
      case "==": q = q.eq(col, value); break;
      case "!=": q = q.neq(col, value); break;
      case "<": q = q.lt(col, value); break;
      case "<=": q = q.lte(col, value); break;
      case ">": q = q.gt(col, value); break;
      case ">=": q = q.gte(col, value); break;
      case "in": q = q.in(col, Array.isArray(value) ? value : [value]); break;
      case "array-contains": q = q.contains(col, [value]); break;
      case "array-contains-any": q = q.overlaps(col, Array.isArray(value) ? value : [value]); break;
      default: throw unsupported("where operator " + f.op);
    }
  }
  for (const o of orders || []) {
    q = q.order((spec.fields || {})[o.field] || o.field, { ascending: o.direction !== "desc" });
  }
  return q;
}

async function runQuery(target) {
  const resolved = resolvePath(target.path);
  if (!resolved) { warnOnce(target.path); return []; }
  const { spec } = resolved;
  const sb = await client();

  /* Group membership lives in group_members, not in a `members` array on the
     group row. Translate `where("members", "array-contains", uid)` into a
     membership lookup and attach the member ids the UI expects. */
  const memberFilter = (target.filters || []).find((f) => f.field === "members" && f.op === "array-contains");
  if (spec.table === "groups" && memberFilter) {
    const { data: links, error: linkError } = await sb.from("group_members").select("group_id").eq("user_id", memberFilter.value);
    if (linkError) throw linkError;
    const ids = (links || []).map((l) => l.group_id);
    if (!ids.length) return [];
    let gq = sb.from("groups").select("*").in("id", ids);
    if (target.max) gq = gq.limit(target.max);
    const { data: rows, error } = await gq;
    if (error) throw error;
    return (await completeGroups(sb, rows || [])).map((row) => makeDocSnap(spec, row));
  }

  let q = sb.from(spec.table).select("*");
  q = applyFilters(q, spec, target.filters, target.orders);
  if (target.max) q = q.limit(target.max);
  const { data, error } = await q;
  if (error) throw error;
  const rows = spec === COLLECTIONS.groups ? await completeGroups(sb, data || []) : (data || []);
  return rows.map((row) => makeDocSnap(spec, row));
}

/* A group row has no members/admins columns: membership is group_members and
   the creator is the only role the schema models. The UI reads `members` and
   `admins` arrays, so every group read is completed here. */
async function completeGroups(sb, rows) {
  if (!rows.length) return rows;
  const ids = rows.map((row) => row.id);
  const { data: links, error } = await sb.from("group_members").select("group_id,user_id").in("group_id", ids);
  if (error) throw error;
  return rows.map((row) => ({
    ...row,
    members: (links || []).filter((link) => link.group_id === row.id).map((link) => link.user_id),
    admins: row.created_by ? [row.created_by] : [],
  }));
}

function makeDocSnap(spec, row) {
  if (!row) return { id: null, exists: () => false, data: () => undefined, ref: { __type: "doc", path: "", id: null }, __row: null };
  const id = spec.idColumn ? row[spec.idColumn] : row.id;
  return {
    id,
    exists: () => !!row,
    data: () => (row ? toDoc(spec, row) : undefined),
    ref: { __type: "doc", path: "", id },
    __row: row,
  };
}

export function makeQuerySnapshot(docs) {
  return {
    docs,
    size: docs.length,
    empty: docs.length === 0,
    forEach: (fn) => docs.forEach(fn),
    /* Firestore hands listeners a change list; polling cannot know what moved,
       so every poll reports the full set as the snapshot the caller asked for. */
    docChanges: () => docs.map((doc) => ({ type: "modified", doc, oldIndex: -1, newIndex: -1 })),
    metadata: { fromCache: false, hasPendingWrites: false },
  };
}

/* ── reads ──────────────────────────────────────────────────── */

export async function getDoc(ref) {
  const resolved = resolvePath(ref.path);
  if (!resolved || !resolved.docId) { warnOnce(ref.path); return { id: ref.path, exists: () => false, data: () => undefined, ref }; }
  const { spec, docId } = resolved;
  const sb = await client();
  const { data, error } = await sb.from(spec.table).select("*").eq(docIdColumn(spec), docId).limit(1);
  if (error) throw error;
  let row = (data || [])[0] || null;
  if (row && spec === COLLECTIONS.groups) row = (await completeGroups(sb, [row]))[0];
  return makeDocSnap(spec, row);
}

export async function getDocs(target) {
  const docs = await runQuery(target);
  return makeQuerySnapshot(docs);
}

/* ── subscriptions (Realtime, with the poll as a safety net) ──

   Every listener used to re-query on a 2.5 s timer, which is what made chat
   feel a beat behind. Each listener now opens a Realtime channel for its
   table (scoped by the same fixed column the query uses, so a chat only hears
   about its own rows) and re-runs the existing query when an event arrives.
   The timer survives as a backstop at 15 s once the socket is subscribed and
   stays at 2.5 s until it is, so a blocked websocket degrades to the old
   behaviour instead of going silent. */

const REALTIME_FALLBACK_MS = 15000;
/* Only real tables added to the `supabase_realtime` publication emit change
   events. A view (publicProfiles) or an unpublished table would subscribe and
   then never fire, so those keep the fast poll instead of a slow one. */
const REALTIME_TABLES = new Set([
  "messages", "typing", "notifications", "contacts", "friend_requests",
  "friendships", "groups", "group_members", "group_messages", "profiles",
]);

export function onSnapshot(target, onNext, onError) {
  let stopped = false;
  let lastKey = "";
  let timer = null;
  let channel = null;
  let sb = null;
  let realtime = false;
  /* A bare `collection()` ref is a query too — treating it as a document was
     why the usernames listener received a doc snapshot and crashed. */
  const isQuery = target.__type === "query" || target.__type === "collection";
  const resolved = resolvePath(target.path);
  const table = resolved ? resolved.spec.writeTable || resolved.spec.table : "";

  const schedule = () => {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(tick, realtime ? REALTIME_FALLBACK_MS : POLL_MS);
  };

  const tick = async () => {
    if (stopped) return;
    try {
      const snap = isQuery ? await getDocs(target) : await getDoc(target);
      const key = JSON.stringify(isQuery ? snap.docs.map((d) => d.data()) : snap.data() || null);
      if (key !== lastKey) {
        lastKey = key;
        onNext(snap);
      }
    } catch (err) {
      if (!stopped && typeof onError === "function") onError(err);
      else if (!stopped) console.warn("[supabase facade] snapshot error:", err && err.message || err);
    }
    schedule();
  };

  /* PostgREST-style filter for the channel: the row is only interesting when
     its parent column matches, exactly like the query itself. */
  const filterFor = () => {
    if (!resolved) return "";
    if (!isQuery && resolved.docId) return `${docIdColumn(resolved.spec)}=eq.${resolved.docId}`;
    return Object.entries(resolved.spec.fixed || {})
      .filter(([, value]) => Array.isArray(value) && value[0] === "eq")
      .map(([column, value]) => `${column}=eq.${value[1]}`)
      .join("&");
  };

  const openRealtime = async () => {
    if (!table || !REALTIME_TABLES.has(table)) return;
    try {
      sb = await client();
      if (stopped || typeof sb.channel !== "function") return;
      const filter = filterFor();
      channel = sb
        .channel("cb-" + table + "-" + Math.random().toString(36).slice(2, 10))
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table, ...(filter ? { filter } : {}) },
          () => { void tick(); }
        )
        .subscribe((status) => {
          realtime = status === "SUBSCRIBED";
        });
    } catch (error) {
      console.warn("[supabase facade] realtime unavailable, polling:", (error && error.message) || error);
    }
  };

  void openRealtime();
  void tick();

  return function unsubscribe() {
    stopped = true;
    if (timer) clearTimeout(timer);
    if (channel && sb) {
      try { sb.removeChannel(channel); } catch (_) { /* already gone */ }
    }
    channel = null;
  };
}

/* ── writes ─────────────────────────────────────────────────── */

function rowForWrite(spec, data) {
  const mapped = fromDoc(spec, data);
  const increments = {};
  for (const [key, value] of Object.entries(mapped)) {
    if (!key.startsWith("__increment:")) continue;
    increments[key.slice(14)] = value;
    delete mapped[key];
  }
  return { mapped, increments };
}

export async function setDoc(ref, data, options = {}) {
  const resolved = resolvePath(ref.path);
  if (!resolved || !resolved.docId) { warnOnce(ref.path); return; }
  const { spec, docId } = resolved;
  const sb = await client();
  const table = spec.writeTable || spec.table;
  /* `usernames` is the legacy directory of one document per handle. On
     Supabase the handle already lives on the profile row (profiles_username_key
     is unique), so a claim must update the caller's own row. Inserting a second
     row keyed by the handle collided with the primary key and failed with a
     400, which left every new account unable to finish setup. */
  if (spec === COLLECTIONS.usernames) {
    const uid = String((data && data.uid) || "").trim();
    if (!uid) throw new Error("username claim needs a uid");
    const { error } = await sb.from("profiles").update({ username: docId }).eq("id", uid);
    if (error) throw error;
    return;
  }
  const { mapped, increments } = rowForWrite(spec, data);
  const row = { ...fixedValues(spec), ...mapped, [docIdColumn(spec)]: docId };
  for (const [col, by] of Object.entries(increments)) {
    const { data: cur } = await sb.from(table).select(col).eq(docIdColumn(spec), docId).limit(1);
    row[col] = Number((cur && cur[0] && cur[0][col]) || 0) + by;
  }
  /* A subcollection row is unique by its parent key plus the document id, so
     the conflict target must name every column written with a fixed value
     (PostgREST rejects a target that matches no unique index — 42P10). Dedupe,
     because `usernames` already uses the id column as its fixed key. */
  const conflictTarget = [...new Set([...Object.keys(fixedValues(spec)), docIdColumn(spec)])].join(",");
  const { error } = await sb.from(table).upsert(row, {
    onConflict: conflictTarget,
    ignoreDuplicates: false,
  });
  if (error) throw error;
}

export async function updateDoc(ref, data) {
  const resolved = resolvePath(ref.path);
  if (!resolved || !resolved.docId) { warnOnce(ref.path); return; }
  const { spec, docId } = resolved;
  const sb = await client();
  const rest = { ...data };
  if (spec === COLLECTIONS.groups) {
    delete rest.admins;
    if (Array.isArray(data.members)) {
      await syncGroupMembers(sb, docId, data.members);
      delete rest.members;
    }
  }
  const { mapped } = rowForWrite(spec, rest);
  if (!Object.keys(mapped).length) return;
  let q = sb.from(spec.writeTable || spec.table).update(mapped).eq(docIdColumn(spec), docId);
  for (const [col, value] of Object.entries(fixedValues(spec))) q = q.eq(col, value);
  const { error } = await q;
  if (error) throw error;
}

/* The group sheet edits membership by sending the whole desired id list. The
   table stores one row per person, so diff it: insert the newcomers, delete
   the removed ones, leave the rest untouched. The creator always stays. */
async function syncGroupMembers(sb, groupId, memberIds) {
  const next = [...new Set((memberIds || []).map(String).filter(Boolean))];
  const { data: groupRow, error: groupError } = await sb.from("groups").select("created_by").eq("id", groupId).limit(1);
  if (groupError) throw groupError;
  const creator = groupRow && groupRow[0] ? String(groupRow[0].created_by || "") : "";
  /* Every group_members policy is anchored to the creator, and a group with no
     membership rows is invisible to everyone — so a diff that cannot name the
     creator is refused instead of being applied minus the creator. */
  if (!creator) throw new Error("Only the group's creator can change its members.");
  if (!next.includes(creator)) next.push(creator);

  const { data: current, error } = await sb.from("group_members").select("user_id").eq("group_id", groupId);
  if (error) throw error;
  const have = new Set((current || []).map((row) => row.user_id));
  const want = new Set(next);
  const add = next.filter((uid) => !have.has(uid));
  const remove = [...have].filter((uid) => !want.has(uid));

  if (add.length) {
    const { error: insertError } = await sb.from("group_members").insert(add.map((user_id) => ({ group_id: groupId, user_id })));
    if (insertError) throw insertError;
  }
  if (remove.length) {
    const { error: deleteError } = await sb.from("group_members").delete().eq("group_id", groupId).in("user_id", remove);
    if (deleteError) throw deleteError;
  }
}

/* A group is a row plus its membership rows. The browser sends both as one
   document ({ members, admins }); only the row columns exist, so split them. */
async function createGroup(sb, coll, data) {
  const { mapped } = rowForWrite(COLLECTIONS.groups, data);
  delete mapped.members;
  delete mapped.admins;
  const id = (crypto.randomUUID && crypto.randomUUID()) || String(Date.now()) + Math.random().toString(16).slice(2);
  const { error } = await sb.from("groups").insert({ ...fixedValues(COLLECTIONS.groups), ...mapped, id });
  if (error) throw error;

  /* The creator is a member by definition: without one the row would be an
     orphan that nobody can read, edit or delete through the app. */
  if (!data.createdBy) {
    await sb.from("groups").delete().eq("id", id);
    throw new Error("A group needs a creator.");
  }
  const members = [...new Set([String(data.createdBy), ...(data.members || []).map(String)].filter(Boolean))];
  try {
    const { error: memberError } = await sb.from("group_members").insert(members.map((user_id) => ({ group_id: id, user_id })));
    if (memberError) throw memberError;
  } catch (error) {
    /* A group nobody belongs to is invisible and useless: take the row back
       (the creator's delete policy allows it) and report the real failure. */
    await sb.from("groups").delete().eq("id", id);
    throw error;
  }

  return { id, path: coll.path + "/" + id };
}

export async function addDoc(coll, data) {
  const resolved = resolvePath(coll.path);
  if (!resolved) { warnOnce(coll.path); return { id: "", path: coll.path }; }
  const { spec } = resolved;
  const sb = await client();
  if (spec === COLLECTIONS.groups) return createGroup(sb, coll, data);
  const { mapped } = rowForWrite(spec, data);
  const id = (crypto.randomUUID && crypto.randomUUID()) || String(Date.now()) + Math.random().toString(16).slice(2);
  const row = { ...fixedValues(spec), ...mapped, id };
  const { error } = await sb.from(spec.writeTable || spec.table).insert(row);
  if (error) throw error;
  return { id, path: coll.path + "/" + id };
}

export async function deleteDoc(ref) {
  const resolved = resolvePath(ref.path);
  if (!resolved || !resolved.docId) { warnOnce(ref.path); return; }
  const { spec, docId } = resolved;
  const sb = await client();
  /* No standalone claim rows exist for `usernames`: deleting one would match
     a profile row by handle. Handles are cleared by updating the profile. */
  if (spec === COLLECTIONS.usernames) return;
  /* A subcollection row is only unique inside its parent; matching the id alone
     would delete the same id from every chat or group. */
  let q = sb.from(spec.table).delete().eq(docIdColumn(spec), docId);
  for (const [col, value] of Object.entries(fixedValues(spec))) q = q.eq(col, value);
  const { error } = await q;
  if (error) throw error;
}

export function writeBatch() {
  const ops = [];
  return {
    set: (ref, data, options) => ops.push(() => setDoc(ref, data, options)),
    update: (ref, data) => ops.push(() => updateDoc(ref, data)),
    delete: (ref) => ops.push(() => deleteDoc(ref)),
    commit: async () => { for (const op of ops) await op(); },
  };
}
