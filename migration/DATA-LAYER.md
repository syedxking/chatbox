# Data layer: Firestore → `migration/js/chat-data.js`

The adapter mirrors the Firestore calls used by `src/app/*.js` so call sites can be
swapped one at a time. It is **not** loaded by the live site.

```js
import { createChatData, chatIdFor } from "./migration/js/chat-data.js";

const data = createChatData({
  supabaseUrl: "https://uqwfppbgvsjjxwqkjdcv.supabase.co",
  supabaseAnonKey: "<anon key>",                 // public by design
  getToken: () => window.Clerk.session.getToken(), // Clerk native integration → role: authenticated
});
```

## Collection → table

| Firestore | Supabase | Notes |
|---|---|---|
| `chats/{chatId}/messages` | `messages` | `chat_id` keeps the existing `least(uid)__greatest(uid)` key |
| `friendships/{a__b}` | `friendships` | pair stored as `user_a`,`user_b` |
| `friendRequests/{id}` | `friend_requests` | `status` enum pending/accepted/declined |
| `groups/{gid}` | `groups` | `members[]` array replaced by `group_members` rows |
| `groups/{gid}/messages` | `group_messages` | |
| `groups/{gid}/typing/{uid}` | **none** | ephemeral — must become a Realtime broadcast |
| `users/{uid}` | `profiles` | `id` **is** the Clerk `sub` |
| `publicProfiles/{uid}`, `usernames/{name}` | `profiles.username` (unique index) | merge of two collections |
| `notifications/{uid}/items` | **none yet** | needs a `notifications` table |
| `settings/{uid}/contacts/{other}` | **none yet** | `blocked`/`muted` need a `contacts` table |
| `reports`, `announcements` | `reports`, `announcements` | direct |
| `users/{uid}/warnings` | `warnings` | direct |

## Call site → method

| Call site | Current Firestore | Adapter method |
|---|---|---|
| `80-chat.js:254-273` | `onSnapshot(query(collection(db,'chats',chatId,'messages'), orderBy(...)))` | `subscribeMessages(chatId, rows => …)` |
| `80-chat.js:650,668` | `addDoc(collection(db,'chats',chatId,'messages'), …)` | `sendMessage({chatId, senderId, text, kind})` |
| `80-chat.js:571` | `updateDoc(ref,{text,editedAt})` | `editMessage(id, text)` |
| `80-chat.js:463` | `updateDoc(ref,{status:'seen'})` | `markSeen(chatId)` **blocked: needs `status` column** |
| `65-people.js:338` | `deleteDoc(doc(...messages,id))` | `deleteMessage(id)` (soft delete) |
| `65-people.js:460,466` | `updateDoc(messageRef,{reactions})` | **blocked: needs `reactions` column** |
| `35-shell.js:597` | `getDoc(doc(db,'friendships',friendshipId(a,b))).exists()` | `areFriends(a,b)` |
| `35-shell.js:592` | `getDoc(doc(db,'friendRequests',id))` | `respondToRequest(id,status)` |
| `40-roles.js:157-172` | `updateDoc(requestRef,{status})` + `setDoc(friendships…)` | `respondToRequest()` does both |
| `social/presence.js:357-373` | unread query `where('receiverId','==',uid)` | **blocked: needs `receiver_id`/`status`** |
| `88-groups.js:483` | `onSnapshot(query(collection(db,'groups'), where('members','array-contains',uid)))` | `listMyGroups(uid)` |
| `88-groups.js:450` | `addDoc(collection(db,'groups'),{name,members,…})` | `createGroup({name, createdBy, memberIds})` |
| `88-groups.js:130` | `onSnapshot(query(collection(db,'groups',gid,'messages'),…limit(300)))` | `listGroupMessages(gid)` / `subscribeMessages` pattern |
| `88-groups.js:371` | `addDoc(groupMessagesRef, messageDoc)` | `sendGroupMessage({groupId, senderId, text})` |
| `88-groups.js:329` | `setDoc(doc(db,'groups',gid,'typing',uid),…)` | `setTyping()` — no-op until Realtime |

## Schema gaps to close before parity

Found by comparing the adapter with the SQL schema (`migration/supabase/schema.sql`):

- `messages.status` — used by `presence.js` for sent/delivered/seen
- `messages.reactions` (jsonb) — reaction picker in `65-people.js`
- `messages.pinned`, `pinned_by` — pin action
- `messages.receiver_id` — cheap denormalisation for unread queries
- `notifications` table — friend-request badge in `35-shell.js`
- `contacts` table (`blocked`, `muted`) — `65-people.js`, `70-profile.js`

## Why polling instead of Realtime

`subscribeMessages` polls with a `created_at` cursor. That is deliberately
temporary: a Supabase Realtime channel needs an authoritative subscription and
reconnect logic, and swapping it in behind the same callback shape is a
self-contained follow-up. Until then, every swapped call site already has the
right interface.

## RLS the adapter depends on

Verified end-to-end by `migration/test/clerk-supabase-e2e.py` (22/22 passing):
own profile visible, stranger's profile hidden, messages only inside a real
friendship pair, `sender_id` cannot be forged, group creation works and the
`groups` policy no longer recurses (`42P17`).
