# ChatBox — Full Fix + Feature Update

## 2026-09-20 (later) — Ownership model: OWNER = ailliahaider702, ADMIN role = sharjeel
✅ `firestore:rules` redeployed. ✅ Roles seeded: ailliahaider702 (`owner`
username, uid l0fq8…) = **role: owner**; sharjeelaillia (`admin` username,
uid kxgWIy…) = **role: admin**.

- **OWNER is `ailliahaider702@gmail.com`** — fixed in rules, admin.js and
  copy1.js. The owner always has panel access (email gate) and is the ONLY
  identity that can change roles (server-enforced).
- **ADMIN is role-based now:** sharjeel holds `role: admin` in their public
  mirror. Panel access, user management, suspend/block, reports, security log
  all still work for role-admins. But **every role write by an admin is
  DENIED by the rules** — including self-re-grant and demoting the owner.
- **Demotion lockout:** when the owner changes an admin to member, the
  admin's open panel watches its own mirror and signs the user out within
  ~1s; the chat-side admin nav button disappears instantly (live role
  watcher); all golden badges vanish app-wide.
- **Owner bootstrap:** on any login, the owner email self-heals
  `publicProfiles.role = 'owner'` (merge-safe, rules-allowed via
  isSystemOwner).
- **Owner row protected:** the panel cannot suspend/block/delete the owner
  account (by email or role), and the role dropdown is rendered for the
  owner only.
- Verified with real Firebase ID tokens: member→grant ✗, admin→grant ✗,
  admin→demote-owner ✗, admin→demote-self ✗, admin lists users ✓,
  admin/member read mirrors ✓ (badges), unauth reads ✗.
- SW: `chatbox-shell-v14`; assets `?v=14`.

## 2026-09-20 — Username login fix (root cause), roles (OWNER/ADMIN/member), username gate for Google, profile details
✅ `firestore:rules` redeployed (roles + hardened privateLogin). ✅ `role: owner`
seeded on the admin account's publicProfiles mirror (verified via API read).

- **"Internal" username login FIXED at the root:** on the free Spark plan the
  `lookupEmailByUsername` callable fails with `functions/internal` (CORS — no
  functions deployed). The old code surfaced that raw error. Now ANY
  `functions/*` failure falls through to the rules-based `privateLogin`
  resolution — verified live: `owner` + wrong password → `invalid-credential`
  (i.e. the email was found; password still required). Confirmed `owner`'s
  privateLogin pointer exists, so username login works immediately.
- **Role system (OWNER / ADMIN / member):** role lives in
  `publicProfiles/{uid}.role` (email-free, readable by all signed-in users).
  Badges: golden **ADMIN** chip, **OWNER** chip in a specialized serif font
  (Cinzel Decorative). Single-owner invariant enforced in rules: only the
  system-owner account (`sharjeelaillia@gmail.com`) can hold `role=owner`, and
  an admin-role grant changes ONLY the role field. Admin panel Users table has
  a per-user role dropdown; sidebar items, search results, chat header, the
  details panel and the public profile all render badges.
- **Google sign-in username gate:** Google accounts without a username get a
  blocking modal (live availability check, create-only claim write) — they
  cannot proceed until they claim one. Registration flow is exempt.
- **Profile page details:** member-since (from account creation), sign-in
  method (Email+password / Google), email verification status, own role badge.
- **Chat header buttons:** replaced by two compact icon buttons pinned to the
  right corner — ⚑ report and ⋮ (3-dots) opening the right→left slide-in
  details panel (details, @username, mute, block, report).
- SW cache bumped to `chatbox-shell-v11`; assets cache-busted `?v=11`.
- **After this:** push/deploy to Vercel; users get v11 automatically.

## 2026-09-18 — Header buttons, slide-in details panel, anti-devtools, admin Security view
✅ `firestore:rules` redeployed (privateLogin pointer + peer block-read +
securityLogs). ✅ privateLogin pointers backfilled for existing accounts
(admin, syed) — **username login now works immediately for them**.

- **Chat header:** ⓘ (right corner) opens a slide-in details panel (right→left)
  with username, online status, bio, member-since, **mute toggle**, **block**,
  and **⚑ report**. The ⚑ report button sits beside it. Both moved right.
- **Username login fixed for real:** the old fallback read `users/{uid}`
  signed-out (denied by privacy rules) → "Internal"/invalid-email errors.
  New `privateLogin/{uid}` email-pointer doc (gettable by uid, never listed,
  never displayed) resolves it; seeded for existing users.
- **Anti-devtools guard:** right-click, F12, Ctrl+Shift+I/J/C/K, Ctrl+U/S
  blocked with an on-screen warning; logged to `securityLogs` and shown in a
  new **Security** view in the admin panel (with ✓ Handled resolution).
  Admins are exempt; mobile browsers are exempt from the size heuristic.
- **Login page:** secure-credit ribbon ("This website is secure to use —
  Created — Sohaib · SYED AILLIA · Sharjeel") slides in top-left; premium
  Plus Jakarta Sans font across all pages.
- **Search cards:** display name on top, @username underneath.
- **Admin panel:** security-log table, toast for unhandled events, hover
  polish. SW cache: `chatbox-shell-v9`.
- **After this:** push/deploy to Vercel; users hard-refresh (old SW v8
  auto-invalidates via the new cache name).

## 2026-09-17 — Security rules DEPLOYED + username login + delete account
✅ `firestore:rules` deployed to `sohaib-chatbox-20260910` — fixes the
"Missing or insufficient permissions" errors (profile save, users directory,
friend search) and the empty friend-search results.

- **Username login:** type username OR email + password. Resolution goes
  through the email-free `usernames` claim (public get is safe — claims hold
  only uid + handle); the private `users/{uid}` read is owner-only, which is
  exactly the login case.
- **Cloud Functions NOT deployed** — they need the Blaze plan (artifactregistry
  API). The app auto-falls-back to the rules path, so everything works.
  Optional upgrade → `firebase deploy --only functions` after enabling Blaze.
- **New:** delete-account danger zone in the profile page (type DELETE),
  legacy-account auto-migration, message slide-in animation, unread count in
  the browser tab title, clickable sidebar name. SW cache: `chatbox-shell-v8`.
- **After this:** redeploy to Vercel (git push), then hard-refresh.

## Why it worked on localhost but broke on Vercel
`vercel.json` security headers (CSP) are ONLY applied by Vercel. Your local
server sends no headers, so everything loaded fine locally. On Vercel the CSP
was missing `https://*.firebasedatabase.app` in `script-src`, so the Firebase
Realtime Database SDK could not load its WebSocket script → presence, typing
and unread counts died on the deployed site.

## Fixed in code
1. **vercel.json** — CSP now allows Firebase RTDB scripts (`*.firebasedatabase.app`),
   `blob:` workers, Firebase logging and Google profile images; Permissions-Policy
   cleaned up; duplicate `font-src` removed.
2. **sw.js** — service worker cache bumped (`chatbox-shell-v5`) so returning
   visitors get the new files. Code/HTML/CSS are network-first, so future
   deploys show up immediately; only icons are cache-first.
3. New features: animated aurora backgrounds + glassmorphism, message sounds
   with a Sounds toggle, copy-message button on every bubble, friends-online
   counter pill in the sidebar.

## 3 things ONLY you can do (browser consoles)
1. **Google Cloud Console → APIs & Services → Credentials → your Browser key
   → Website restrictions → HTTP referrers** — add:
   - `https://chatbox32.vercel.app/*`
   - `https://chatbox33.vercel.app/*`
   - `https://*.vercel.app/*`
   - `https://sohaib-chatbox-20260910.firebaseapp.com/*`
   - `http://localhost:*/*` (development)
   This fixes `API_KEY_HTTP_REFERRER_BLOCKED` (403) and the blank
   "The requested action is invalid." popup.
2. **Firebase Console → Authentication → Settings → Authorized domains** — add
   `chatbox32.vercel.app`, `chatbox33.vercel.app` (and any other Vercel domain).
3. **Deploy the rules** so unread counts and presence work:
   ```
   firebase deploy --only firestore:rules,database
   ```

## After deploying
Hard refresh once (`Ctrl+Shift+R`). If the old page persists, DevTools →
Application → Service Workers → Unregister, then reload.
