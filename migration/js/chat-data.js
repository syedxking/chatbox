/**
 * chat-data.js — Supabase data layer for ChatBox (migration).
 *
 * Mirrors the Firestore call sites used by src/app/*.js so a call site can be
 * swapped one at a time. Nothing here is loaded by the live site: it lives in
 * migration/ and is imported only by the new code path.
 *
 *   Firestore                                ->  this adapter
 *   ---------------------------------------------------------------
 *   collection(db,'chats',id,'messages')     ->  listMessages(chatId)
 *   onSnapshot(query(...messages...))        ->  subscribeMessages(chatId, cb)
 *   addDoc(messagesRef, messageDoc)          ->  sendMessage(msg)
 *   updateDoc(messageRef,{text,editedAt})    ->  editMessage(id, text)
 *   deleteDoc(messageRef)                    ->  deleteMessage(id)
 *   updateDoc(messageRef,{status:'seen'})    ->  markSeen(chatId)
 *   getDoc(doc(db,'friendships',fid))        ->  areFriends(a, b)
 *   collection(db,'friendships')             ->  listFriends(uid)
 *   setDoc(doc(db,'friendRequests',rid))     ->  sendFriendRequest(...)
 *   updateDoc(requestRef,{status})           ->  respondToRequest(...)
 *   collection(db,'groups') where members    ->  listMyGroups(uid)
 *   addDoc(collection(db,'groups'), {...})   ->  createGroup(...)
 *   collection(db,'groups',gid,'messages')   ->  listGroupMessages(gid)
 *   addDoc(groupMessagesRef, doc)            ->  sendGroupMessage(...)
 *   setDoc(doc(db,'groups',gid,'typing',uid))->  setTyping(gid, on)   [see note]
 *
 * Auth: the caller passes a token getter. With Clerk's native Supabase
 * integration that is simply `() => window.Clerk.session.getToken()` — the
 * token already carries `role: authenticated`, so RLS sees an authenticated
 * user and `auth.jwt() ->> 'sub'` equals the Clerk user id.
 */

/** Fields the current Firestore documents carry that the SQL schema lacks. */
export const SCHEMA_GAPS = Object.freeze({
  messages: [
    "receiver_id",   // Firestore stores it per message; SQL derives the pair from chat_id
    "status",        // sent / delivered / seen  (presence.js moves these)
    "reactions",     // map uid -> emoji (67-message reactions)
    "pinned",        // pinned + pinned_by (pin action in 65-people.js)
  ],
  groups: ["photo_url", "members[]"],       // SQL uses the group_members table instead
  group_messages: ["reactions", "pinned"],
  ephemeral: ["typing"],                    // Firestore subcollection; use Realtime broadcast, not a table
});

const nowIso = () => new Date().toISOString();

/**
 * @param {{supabaseUrl:string, supabaseAnonKey:string, getToken:() => Promise<string|null>}} cfg
 */
export function createChatData({ supabaseUrl, supabaseAnonKey, getToken }) {
  if (!supabaseUrl || !supabaseAnonKey) throw new Error("createChatData: missing supabaseUrl/supabaseAnonKey");
  const base = supabaseUrl.replace(/\/+$/, "") + "/rest/v1";

  async function request(path, { method = "GET", body, prefer, headers = {} } = {}) {
    const token = await getToken();
    if (!token) throw new Error("not signed in");
    const res = await fetch(`${base}/${path}`, {
      method,
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...(prefer ? { Prefer: prefer } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    const data = text ? safeJson(text) : null;
    if (!res.ok) {
      const err = new Error(`supabase ${method} ${path} -> ${res.status} ${data?.message || text}`);
      err.status = res.status;
      err.code = data?.code;
      throw err;
    }
    return data;
  }

  /* ── messages (chats/{chatId}/messages) ───────────────────────────── */

  /** @param {string} chatId deterministic pair id: least(uid)__greatest(uid) */
  async function listMessages(chatId, { limit = 300 } = {}) {
    const rows = await request(
      `messages?chat_id=eq.${encodeURIComponent(chatId)}&deleted_at=is.null&order=created_at.asc&limit=${limit}`
    );
    return rows.map(toMessage);
  }

  /**
   * Stand-in for onSnapshot(). Polls with a monotonic cursor because a
   * WebSocket subscription is a separate piece of work (see the ranked list).
   * Returns an unsubscribe function, same shape as the Firestore listener.
   */
  function subscribeMessages(chatId, onRows, { intervalMs = 2500 } = {}) {
    let stopped = false;
    let lastSeen = null;
    const tick = async () => {
      if (stopped) return;
      try {
        const filter = lastSeen ? `&created_at=gt.${encodeURIComponent(lastSeen)}` : "";
        const rows = await request(
          `messages?chat_id=eq.${encodeURIComponent(chatId)}&deleted_at=is.null${filter}&order=created_at.asc&limit=300`
        );
        if (rows.length) {
          lastSeen = rows[rows.length - 1].created_at;
          onRows(rows.map(toMessage));
        }
      } catch (_) {
        /* network blips are not fatal for a poller */
      }
      if (!stopped) setTimeout(tick, intervalMs);
    };
    tick();
    return () => { stopped = true; };
  }

  async function sendMessage({ chatId, senderId, text, kind = "text", attachment = null, replyTo = null }) {
    const [row] = await request("messages", {
      method: "POST",
      prefer: "return=representation",
      body: { chat_id: chatId, sender_id: senderId, body: text, kind, attachment, reply_to: replyTo },
    });
    return toMessage(row);
  }

  async function editMessage(id, text) {
    await request(`messages?id=eq.${id}`, { method: "PATCH", body: { body: text, edited_at: nowIso() } });
  }

  /** Soft delete, matching the `deleted_at` column. Firestore hard-deleted. */
  async function deleteMessage(id) {
    await request(`messages?id=eq.${id}`, { method: "PATCH", body: { deleted_at: nowIso() } });
  }

  async function markSeen(chatId) {
    await request(`messages?chat_id=eq.${encodeURIComponent(chatId)}`, {
      method: "PATCH",
      body: { /* placeholder: needs the `status` column, see SCHEMA_GAPS */ },
    });
  }

  /* ── friendships ─────────────────────────────────────────────────── */

  async function areFriends(a, b) {
    const [x, y] = orderPair(a, b);
    const rows = await request(`friendships?user_a=eq.${x}&user_b=eq.${y}&select=user_a&limit=1`);
    return rows.length > 0;
  }

  async function listFriends(uid) {
    const rows = await request(
      `friendships?or=(user_a.eq.${uid},user_b.eq.${uid})&select=user_a,user_b,created_at`
    );
    const otherIds = rows.map((r) => (r.user_a === uid ? r.user_b : r.user_a));
    if (!otherIds.length) return [];
    const profiles = await request(
      `profiles?id=in.(${otherIds.map((i) => `"${i}"`).join(",")})&select=id,username,name,photo_url,status`
    );
    return profiles;
  }

  async function sendFriendRequest({ senderId, receiverId }) {
    const [row] = await request("friend_requests", {
      method: "POST",
      prefer: "return=representation",
      body: { sender_id: senderId, receiver_id: receiverId },
    });
    return row;
  }

  async function respondToRequest(requestId, status /* 'accepted' | 'declined' */) {
    const [row] = await request(`friend_requests?id=eq.${requestId}`, {
      method: "PATCH",
      prefer: "return=representation",
      body: { status, responded_at: nowIso() },
    });
    if (status === "accepted" && row) {
      const [a, b] = orderPair(row.sender_id, row.receiver_id);
      await request("friendships", {
        method: "POST",
        prefer: "resolution=ignore-duplicates,return=minimal",
        body: { user_a: a, user_b: b },
      });
    }
    return row;
  }

  /* ── groups ──────────────────────────────────────────────────────── */

  async function listMyGroups(uid) {
    const memberships = await request(`group_members?user_id=eq.${uid}&select=group_id`);
    const ids = memberships.map((m) => m.group_id);
    if (!ids.length) return [];
    return request(`groups?id=in.(${ids.map((i) => `"${i}"`).join(",")})&select=id,name,created_by,created_at`);
  }

  async function createGroup({ name, createdBy, memberIds = [] }) {
    const [group] = await request("groups", {
      method: "POST",
      prefer: "return=representation",
      body: { name, created_by: createdBy },
    });
    const rows = [...new Set([createdBy, ...memberIds])].map((user_id) => ({ group_id: group.id, user_id }));
    await request("group_members", {
      method: "POST",
      prefer: "resolution=ignore-duplicates,return=minimal",
      body: rows,
    });
    return group;
  }

  async function addGroupMember(groupId, userId) {
    await request("group_members", {
      method: "POST",
      prefer: "resolution=ignore-duplicates,return=minimal",
      body: { group_id: groupId, user_id: userId },
    });
  }

  async function listGroupMessages(groupId, { limit = 300 } = {}) {
    const rows = await request(
      `group_messages?group_id=eq.${groupId}&deleted_at=is.null&order=created_at.asc&limit=${limit}`
    );
    return rows.map(toMessage);
  }

  async function sendGroupMessage({ groupId, senderId, text, kind = "text", attachment = null }) {
    const [row] = await request("group_messages", {
      method: "POST",
      prefer: "return=representation",
      body: { group_id: groupId, sender_id: senderId, body: text, kind, attachment },
    });
    return toMessage(row);
  }

  /**
   * Typing indicators have no table by design: they are ephemeral. Until the
   * Realtime channel exists this is a no-op so call sites can be swapped now.
   */
  async function setTyping(/* groupId, on */) { return undefined; }

  return {
    listMessages, subscribeMessages, sendMessage, editMessage, deleteMessage, markSeen,
    areFriends, listFriends, sendFriendRequest, respondToRequest,
    listMyGroups, createGroup, addGroupMember, listGroupMessages, sendGroupMessage, setTyping,
    _request: request,
  };
}

/* ── helpers ─────────────────────────────────────────────────────────── */

/** Same ordering rule the Firestore code uses for chat ids. */
export function orderPair(a, b) {
  // Must match `friendships_order` (user_a < user_b) under the server
  // collation, which is not JS code-unit order for mixed-case Cuids.
  return a.localeCompare(b, "en") <= 0 ? [a, b] : [b, a];
}

export function chatIdFor(a, b) {
  const [x, y] = orderPair(a, b);
  return `${x}__${y}`;
}

function safeJson(text) {
  try { return JSON.parse(text); } catch { return null; }
}

/** SQL row -> the shape the UI already consumes. */
function toMessage(row) {
  return {
    id: row.id,
    chatId: row.chat_id ?? row.group_id,
    senderId: row.sender_id,
    type: row.kind,
    text: row.body,
    attachment: row.attachment,
    replyTo: row.reply_to,
    editedAt: row.edited_at,
    deletedAt: row.deleted_at,
    createdAt: row.created_at,
  };
}
