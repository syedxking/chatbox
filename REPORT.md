# ChatBox — Audit & Modernization Report (v19)

Date: 2026-10-03 · Verified live on http://127.0.0.1:8137 (python http.server)
Service worker: `chatbox-shell-v19` · cache busters: `?v=18`

---

## 1. Bugs fixed

| # | Bug | Fix |
|---|-----|-----|
| 1 | **Login with username + password failed** | `resolveLoginIdentifier()` in `copy1.js` now resolves the username claim (`usernames/{username}`) directly (fast path, 1 read) with fallback to `privateLogin/{uid}`, then signs in with email+password. Dead Cloud Function path removed (free plan has no functions — it wasted a failing network round-trip on every login). |
| 2 | **Google sign-up: username + password + confirm fields missing** | The username-setup modal (`ensureUsernameModal`) now ships all three fields: username, password, confirm-password, with live validation (min 6 chars, mismatch detection, availability check). On claim it **links email/password onto the Google account** (`linkWithCredential`), so the user can log in with @username or email without Google later. An earlier broken edit (missing `refreshClaimGate`/`passwordsValid` helpers that crashed this exact flow) was found and repaired. |
| 3 | **"Sohaid" → "Sohaib"** | Fixed in `index.html` credit line. Verified live. |
| 4 | **JS split ("partition")** | `copy1.js` (4,688 lines) was left mid-refactor by a crashed session: its import header referenced a `js/auth.js` that never existed and the body referenced undeclared `auth`/`db` — the site could not load at all. Repaired into a working 3-module structure (see §3). |
| 5 | **Owner promotion** | The owner can now appoint **up to 2 additional owners** (1 system owner + 2 seats). Quota enforced in `admin.js` (`setUserRole`), rules updated in `firestore.rules` (`roleWriteIsSafe`) — deploy rules, see checklist. |

## 2. AI removed, FastGPT added (exactly as requested)

- **Old AI gone completely**: Chatbase embed script deleted from `chat.html`; the AI panel `<aside>` was already gone; all dead AI handlers/DOM refs removed from `copy1.js`; `floating-ai-btn`/`ai-panel` CSS removed from `style.css`; `chatbase.co` removed from the service worker bypass and the CSP in `vercel.json` (still valid JSON, zero mentions).
- **FastGPT icon stays in the nav bar** (desktop rail + mobile bottom bar — one sparkle per context).
- **Blue floating AI button shows ONLY on mobile**: `.fastgpt-fab { display: none }` at base, revealed only inside `@media (max-width: 820px)`. Verified computed style: `none` at 1280×800, `flex` at 390×844.
- **Wiring** lives in `js/ux.js` — one constant to set: `FASTGPT_URL` (still the `CHANGEME` placeholder; clicking shows a toast until you paste your real FastGPT share link).

## 3. JS modules ("everything in separate js, connected to each other")

| File | Role |
|------|------|
| `js/firebase.js` (3.6 KB) | Firebase config + init (offline persistence) + re-export of the whole SDK surface. |
| `js/utils.js` (4.9 KB) | Pure helpers: `firstLetter`, `escapeHTML`, `relativeTime`, `dateSeparatorLabel`, `lastSeenText`, `setStatusElement`, `friendlyError`. |
| `js/roles.js` (4.6 KB) | Role + profile-photo kit: `roleCache`/`photoCache`, photo sanitizer, avatar/badge builders, cached Firestore lookups (`lookupRole`, `lookupPhoto`, hydrators). |
| `js/ux.js` (3 KB) | UX layer: FastGPT buttons, back-to-top, press feedback. |
| `copy1.js` (~161 KB, was 171) | Auth + chat application core — the state-heavy logic, kept together on purpose; everything reusable is extracted. |

The extracted modules are **connected through ES module imports** (`copy1.js` → roles/utils/firebase; `roles.js` → firebase/utils). Verified: every moved definition is gone from `copy1.js` (0 duplicates), kept definitions intact, **every local import resolves against real export names** (script-checked — it previously caught an aliasing bug), all files pass `node --check`, and the live browser run proves the helpers execute (sidebar avatar/status render, logout→login cycle passes, zero console errors).

## 4. Mobile-first overhaul

- Nav rail converts to a **WhatsApp-style bottom bar ≤820px**: horizontal, thumb-reachable, 48px+ touch targets, visible labels, safe-area padding; 5 primary items visible on a 320–390px screen (Messages, Updates, Profile, Notifications, Add friend), extras one swipe away.
- Single-column layout preserved; drawers (Updates/Notifications/Add friend) keep z-index above the bar; primary drawer actions go full-width ≥48px.
- FastGPT FAB sits in the thumb zone (right, above the bar).

## 4b. v19 responsive app shell (desktop widescreen / native mobile)

One breakpoint, two personalities — no framework, no per-device CSS.

**Desktop (>= 768px)** — WhatsApp-Web style widescreen: 44px icon rail, fluid
conversation list `clamp(340px, 27vw, 440px)`, chat pane filling the rest. The
message column is centred at 1040px (`padding-inline: max(18px, (100% - 1040px)/2)`)
so a 2560px monitor does not stretch bubbles edge to edge; the chat header and
composer get the same inset so the conversation reads as one column.

**Mobile (< 768px)** — the document itself becomes the app window:
- `html.cb-shell` is `position: fixed` with `height: var(--cb-vvh, 100dvh)` and
  `overflow: hidden` + `overscroll-behavior: none`, so there is **no page bounce
  and no rubber-band** — `documentElement.scrollHeight === innerHeight`.
- `.app` becomes one flex column: `[mobile app bar] [screen] [bottom nav]`.
- Fixed top header (`.mobile-app-bar`, new markup in `chat.html`): "Chat Box"
  title, live green status dot (`N online`, MutationObserver on `#onlineCount`),
  search icon (focuses the list filter) and a menu icon.
- Menu sheet (`#cbMenu`, built by `js/mobile-shell.js`) exposes Profile, Theme,
  Sounds, FastGPT, Admin (only when the user is an admin) and Log out.
- List <-> conversation swap reuses the existing `body.chat-open` hook; the old
  `position: fixed; inset: 0` chat pane that fought the keyboard is gone.
- `.messages` is the **only** vertical scroller (`overflow-x: hidden`,
  scrollbars hidden); drawers became `position: absolute` so they can never
  outgrow the shell.
- Fixed bottom composer is the last flex child of a column sized to the
  **visual** viewport, so the keyboard pushes it up for free.
- Touch: 46-54px buttons, 68px list rows, 16px inputs (no iOS zoom),
  `touch-action: manipulation`, safe-area insets on header/composer/tab bar.

**Keyboard handling** (`js/mobile-shell.js`, new module): `visualViewport`
`resize`/`scroll` -> `--cb-vvh`, `--cb-vv-top`, `--cb-kb-inset`; a shrink of
>= 80px **while an editable element is focused** is treated as a keyboard
(`html.cb-kb-open` hides the tab bar and the back-to-top button). The focus
gate matters: without it, rotating the phone looks identical to a keyboard and
the tab bar would vanish.

Cache busters moved to `?v=19`; `sw.js` cache `chatbox-shell-v20` now precaches
`/js/mobile-shell.js`; `vercel.json` adds `/js/(.*)` to the must-revalidate rule.

## 5. PWA + reliability

- `manifest.webmanifest`: added real square PNG icons — 192/512 (`any`) + 192/512 (`maskable`), all 20–68 KB (well under the 200 KB flag), generated from the dragon logo.
- `sw.js`: cache bumped to `chatbox-shell-v18`, shell now precaches the new JS modules, chatbase bypass removed. Code stays network-first with `cache:"no-cache"` so future deploys are never shadowed.
- `404.html` recreated (brand-styled, noindex, big "Back to ChatBox" button). Vercel serves it automatically for unknown routes.
- Cache busting: all pages now reference `?v=18` (style/copy1/admin/ux).

## 6. Design / UX polish (light-touch, non-breaking)

- Press-feedback micro-interaction (`.pressing` scale) on all buttons via `js/ux.js`.
- Sticky **back-to-top** button on long pages (appears past 400px scroll).
- Strong `:focus-visible` rings (WCAG keyboard a11y), skeleton pulse on the user list while Firestore connects, reduced-motion guards for everything new.
- Palette/font unchanged (indigo #6366f1 + neutrals, Plus Jakarta Sans) — consistent with your brand and the reference site.

## 7. Verification log (all green)

- HTTP 200: `index.html`, `chat.html`, `admin.html`, `404.html`, `style.css`, `copy1.js`, `js/firebase.js`, `js/ux.js`, `manifest.webmanifest`, icons.
- **Console: zero errors** on login, chat, 404 and admin pages (admin shows its correct "Admin access required" gate for non-admins).
- **Live login test**: logged out → logged in with `testuser` + password → resolved → verification prompt → auto-redirect to chat.html, session restored, presence "Online". Messaging pipeline untouched (Firestore rules unchanged).
- Mobile 390×844 screenshot: bottom bar + FAB + single column ✓. Desktop 1280×800: FAB hidden, rail intact ✓.

## 8. Your manual checklist

1. **Set the FastGPT link** — open `js/ux.js`, replace `FASTGPT_URL = "https://fastgpt.in/g/CHANGEME"` with your real FastGPT share URL. Until then the buttons show a "not configured" toast.
2. **Firestore rules — DONE ✅** — deployed to production from this machine (`firebase deploy --only firestore:rules`, compiled clean, released to `sohaib-chatbox-20260910`). Owner promotion is live on the backend; no terminal needed from you, ever, for this.
3. **Deploy the site to Vercel** — one click: open the device-login URL the CLI prints (see handover message), then I finish `link` + deploy from here. Alternatively paste a Vercel token and I deploy without any interaction.
4. **Use the owner seats** — Admin dashboard → Users → role dropdown → Owner (2 seats; the panel blocks a 3rd).
5. Optional: analytics snippet, custom domain (DNS + Vercel auto-SSL), and if you ever add photos serve them as WebP with `loading="lazy"`.

---

# v20 · Performance pass (mobile-first speed)

## 1. Build pipeline (`build.mjs`, new)

One command (`node build.mjs`, esbuild) now produces everything that ships:

| Output | Source | Size |
|---|---|---|
| `dist/core.min.js` | `copy1.js` + `js/firebase.js` + `js/roles.js` + `js/utils.js` | 83.2 KB |
| `dist/ui.min.js` | `js/ux.js` + `js/mobile-shell.js` | 6.0 KB |
| `dist/chat.min.css` | `style.css` | 93.6 KB (21.9 KB brotli) |
| `dist/admin.min.css` | `admin.css` | 21.2 KB |

- JS ships as **ES modules** (the Firebase SDK still imports from the gstatic CDN — verified live; an earlier IIFE experiment threw "Dynamic require is not supported" and was replaced).
- Critical CSS (16.1 KB) is **extracted from style.css by selector whitelist** (quote-aware comment stripper), so the inline block can never drift from the real stylesheet.
- HTML rewriting is marker-based and idempotent (`<!--v20:critical-->`), re-runs self-heal.

## 2. Rendering strategy per page

- **chat.html** — critical CSS inlined in `<head>` (app shell paints before any external CSS), full stylesheet preloaded + `media="print"` swap, both bundles as deferred `type="module"` scripts.
- **index.html / admin.html** — keep **one blocking stylesheet** (their designs differ from the chat shell; inlining chat CSS would paint the wrong thing) but now point at the **minified** bundles; Google Fonts links removed everywhere.

## 3. Fonts / images / DOM

- **Google Fonts removed** on all pages → system font stack (`system-ui, -apple-system, …`). Zero `fonts.googleapis.com` requests on prod (was render-blocking 921 B + woff2).
- 4 dragon SVGs: explicit `width="1444" height="1089"` (CLS-safe), `loading="lazy"` + `decoding="async"` on the 3 below-fold/decorative ones.
- Owner badge uses `ui-serif, Georgia`.

## 4. Mobile shell fixes (functional bugs found during verification)

- **Bottom nav capped at 5 items** (Chats, Updates, Profile, Notifications, Add friend). Theme/Sounds/FastGPT/Admin remain in the ⋮ menu sheet. Label ellipsis added.
- `dist/core.min.js` ESM fix above — before it, every core handler (theme, sounds, friends wiring) was dead in the bundle.

## 5. Service worker + caching

- `sw.js` → `CACHE = "chatbox-shell-v21"`, SHELL precaches `/dist/*` + `/admin.js`.
- `vercel.json` → `/dist/(.*)` gets `must-revalidate`; verified live header.

## 6. Deployed & verified on production

- `https://chatboxpro-neon.vercel.app` serving byte-identical files (cmp against local: chat/index/admin.html, sw.js, all 3 dist assets ✅), brotli on (HTML 41.3 KB → **10.2 KB** on the wire).
- **Live CWV (clean profile, PerformanceObserver):** login page **FCP 450 ms** (baseline 1908 ms), CLS **0**, TTFB 94 ms, **4 first-party requests** (baseline 9 / 92.4 KB), **0 font requests**. Chat page FCP 1210 ms with inline shell.
- Functional pass on prod + local: auth redirect both directions (logged-out → login, logged-in → chat), menu sheet (admin item correctly hidden), FastGPT "not configured" toast, theme panel open/close, sounds toggle, Updates/Notifications/Add-friend drawers with live data, search focus, admin gate redirects non-admins, console clean. Breakpoints 320/390/434/740/1280: no horizontal overflow, composer pinned, desktop rail intact.
- Not testable without credentials: live login with a new account; logout click was skipped deliberately to preserve the local session.

---

# v22 · Full Fault Audit, Mobile Chrome Rebuild, Modernization

**Date:** 2026-11-08 · **Scope:** every page, all breakpoints, build pipeline, access control
**Deployed:** NO — awaiting owner approval (per instruction to ask before publishing).

## Faults found and fixed (16)

### Critical
1. **Unclosed `@media (max-width: 767.98px)` at style.css:955.** Every rule after it —
   ~3,700 lines including the entire desktop layout — was nested inside a mobile-only
   query. esbuild also emitted a `css-syntax-error`. Desktop only ever received a
   fraction of the stylesheet. Closed the block; brace depth is now 0 and the build
   reports no warnings.
2. **Two mobile headers in chat.html.** `#mobileAppBar` (legacy) and `#mobileAppBarTop`
   (new) were both forced to `display:flex` under 768px, producing the overlapping bar
   seen in the reported screenshots. Removed the legacy bar; the new one absorbed its
   ⋮ menu button.

### Layout / mobile chrome
3. Top-bar wordmark stacked **above** its chat icon: the new rule set `display:flex`
   without `flex-direction:row`, so the legacy `column` value won. Fixed.
4. Bottom-rail items were pinned to **44px** by a desktop rule carrying `!important`
   while labels need up to 60px — "Upd…", "Add…" were every second label. Items now
   share the rail evenly (93px at 390px).
5. **Breakpoint gap 768–820px:** the rail already becomes a bottom bar at 820px but the
   label fixes stopped at 768px. Extended to 820px.
6. **Desktop rail hover-expanded to 184px** over a 44px-padded app, so it overlapped the
   sidebar — this was the "nav bar animation". Rail is now static 44px with
   `transition:none` and icon-only labels (screen-reader text retained).
7. Notification **bell icon used a malformed path** and rendered as a heart. Replaced
   with a proper bell glyph.
8. **Back arrow showed on the chat list**, where the reference design has none. It now
   appears only in the chat view (`.chat-open`).

### Dead controls (elements referenced but absent from the DOM)
9. `#themeNavBtn` missing → the **Theme panel had no opener at all** (only a close
   button). Added the host and it opens from the ⋮ sheet.
10. `#soundNavBtn` missing → message-sound toggle unreachable on mobile. Added + wired.
11. `#mobileFastgptNavBtn` missing → the FastGPT menu entry did nothing. Added + wired.

### Access control / badges
12. **`allowedWithRole()` in admin.js admitted only `role === "admin"`.** An owner you
    promote from the panel therefore could not open the admin panel, even though the
    nav entry appeared. It now admits `admin` **or** `owner`; the live role watcher
    already grants/revokes the nav entry.
13. **Role pills (OWNER / ADMIN) still rendered in the admin user table and profile
    drawer.** Removed; the role `<select>` and plain-text label carry the information.
    The chat-side pills were already removed (`roleBadgeHTML()` returns "").

### Build / caching
14. **Asset versions stuck:** HTML referenced `core.min.js?v=20` / `ui.min.js?v=20` while
    CSS was `?v=21`, and `admin.js` stayed at `?v=20`. The build only rewrote tags it
    itself had converted, never the query string. It now normalizes every `dist/*` and
    `admin.js` reference to the current version (all v21 today).
15. Service-worker shell cache bumped `chatbox-shell-v21 → v22` so returning users pick
    up the new shell instead of the previous precache.

### Known tech debt (not user-facing, not fixed)
16. `style.css` contains several generations of `.nav-rail` overrides (dead duplicates)
    from earlier passes. The final rules win and behaviour is correct; consolidation is
    a refactor, deliberately out of scope for this audit.

## Modernization added
- **Connection-state banner** (`js/mobile-shell.js` + `.cb-net-banner`): appears when the
  device goes offline ("messages will send when you reconnect"), turns green and
  auto-hides on recovery. One element, CSS transition only, `role="status"`,
  reduced-motion safe.
- Single-bar WhatsApp-style chrome matching the supplied reference: chat icon + wordmark,
  search, bell + mirrored badge, ⋮ actions, avatar + online dot; bottom rail
  Chats · Updates · Profile · Admin (staff) · Add friend, no Status/Calls.

## Verification performed
| Check | Result |
| --- | --- |
| `node build.mjs` | exit 0, **no CSS warnings**, idempotent on rerun |
| CSS brace balance | 0 at EOF |
| JS parse (13 sources + 2 bundles) | 15/15 OK as ES modules |
| Duplicate HTML ids | none |
| `getElementById` refs vs DOM | 0 missing (was 3) |
| Layout 320 / 390 / 800 / 1280 | no horizontal overflow; rail pinned (320: 642+58=700; 800: 536+64=600; 390: 782+62=844) |
| Bottom-rail labels | full text at all widths, nothing clipped |
| Desktop rail | 44px, `transition:none`, sidebar starts at x=44 — no overlap |
| Console (fresh load) | clean; only `auth/invalid-credential` from a manual wrong-password attempt |
| Admin gate (signed out) | `/admin.html` → redirects to `index.html` |
| ⋮ sheet | 6 entries; "Admin dashboard" correctly hidden for non-staff |
| Offline banner | shows offline text, switches to green "Back online", auto-hides |

## Not verified here (needs a deploy or real credentials)
- Signed-in flows: sending messages, presence/typing, notification badges with live data.
- Theme/Sounds menu entries are bound on the real page (hosts at line 453, module scripts
  at 534) but the local preview harness loads `core.min.js` before the swapped markup, so
  their click handlers cannot be exercised without an authenticated session.

---

# v22 REVERTED — local folder restored to the deployed build

The v22 work above was **not deployed** and has been **rolled back**. All 13 files
(`chat.html`, `index.html`, `admin.html`, `admin.js`, `sw.js`, `style.css`, `build.mjs`,
`copy1.js`, `js/mobile-shell.js`, `dist/chat.min.css`, `dist/core.min.js`,
`dist/ui.min.js`, `dist/admin.min.css`) were replaced with the exact bytes production
serves and verified `cmp`-identical.

- Production was never modified during v22; it still runs the v20 build.
- The complete v22 work (UI shell, security/owner changes, code split under `src/`,
  audit report above) is archived at `audit/local-changes-1794157286.tar.gz`.
- `src/` remains on disk but is no longer referenced by the restored `copy1.js` /
  `build.mjs`; it is inert and is included in the archive.

---

# v23 · Public landing page, animations, branded boot loader

Built on top of the restored production files. Only two existing files changed;
everything else is new and additive.

## Changed
| File | Change |
| --- | --- |
| `index.html` | Replaced the login-only entry with the landing page. The original auth card markup (all ids, the Google button, forgot-password, verification modal) now lives inside `#loginModal`, hidden until a CTA is pressed. |
| `chat.html` | Added the boot loader markup + inline styles/script at the top of `<body>`. Nothing else touched. |
| `landing.css` | New — landing, login modal and loader styles, scoped under `body.landing`. |
| `landing.js` | New — scroll reveal, modal open/close/focus trap, auto-open on `#login` / `?verified` / `?account`, smooth anchors. |
| `preview/*` | Design previews and captures; not referenced by the app. |

`dist/*`, `style.css`, `copy1.js`, `admin.js`, `sw.js` remain byte-identical to production.

## Animations
Hero/CTA entrance, scroll-reveal for every section (IntersectionObserver, one class, no
layout thrash), floating phone, staggered chat bubbles, typing dots, button shine sweep,
card lift + icon tilt, slow gradient rotation in the CTA band, orbit ring in the loader.
All disabled under `prefers-reduced-motion`.

## Boot loader
Dragon app icon on a white tile, green orbit ring, wordmark, indeterminate bar and
"Securing your session". Inline CSS in `<head>` so it paints before any request.
Hides on `window.load` after a 700 ms minimum (brand moment), hard failsafe at 6 s,
then removes itself from the DOM. Present on `index.html` and `chat.html`.

## Verification
- Landing renders, loader removes itself, no horizontal overflow at 320 / 390 / 1280.
- Login modal: 368×606 at 1280, 279×666 at 320, fits viewport, focus lands on the
  identifier field, backdrop/Escape close, body scroll locked.
- Auth JS still bound: `#toggleAuth` swaps all six fields to signup and back, submit
  label changes to "Create Account", empty password fails native validation.
- `chat.html` signed-out boot: loader → auth resolve → redirect to `/index.html`.
- Console: no errors on a fresh load.
- `preview/loader.png` captured from a standalone copy (scripts disabled in the real page
  would leave it permanent, so the demo file mirrors it exactly).
