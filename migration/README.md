# ChatBox — platform migration (Clerk + Supabase + Resend + analytics)

This folder is the **new stack**, kept separate from the live Firebase app. Nothing
here runs on saschatbox.web.app, so the current site keeps working while this is
built. Cut over only when parity is reached.

```
migration/
├── supabase/
│   ├── schema.sql                  # tables, indexes, RLS  (run first)
│   └── functions/resend-send/      # Edge Function: transactional email via Resend
└── .env.example                    # every key the new stack needs
```

## What each service does here

| Service | Role | Where its key lives |
|---|---|---|
| **Clerk** | sign-in, sign-up, Google, password reset, sessions | publishable key in the browser, secret key only on the server |
| **Supabase** | Postgres, realtime, RLS | anon key in the browser (safe — RLS enforces), service role only on the server |
| **Resend** | verification + notification email | server only (Edge Function secret) |
| **Cloudflare** | DNS, WAF, bot protection, TLS | dashboard only |
| **PostHog** | product analytics | project key in the browser (public by design) |
| **Sentry** | error tracking | DSN in the browser (public by design) |
| **UptimeRobot** | uptime monitoring | dashboard only |
| **DigitalPlat** | the domain itself | dashboard only |

## Order of work (each step is verifiable on its own)

### 1. Domain — `chatbox.dpdns.org`
1. DigitalPlat dashboard → register `chatbox` with suffix `.dpdns.org`.
2. It requires **external nameservers**: first add the domain in Cloudflare
   (Websites → Add a site → Free plan), copy the two Cloudflare nameservers,
   then paste them into DigitalPlat. Delegation can take a while.
3. When Cloudflare shows the zone as active, add records:
   - `CNAME chatbox → <your-project>.supabase.co` (for the new app), or
   - `A`/`CNAME` to Firebase Hosting while the old app is still live.
4. Cloudflare → SSL/TLS → **Full (strict)**. Turn on Bot Fight Mode + a rate
   limit rule on `/login` and `/api/*`.

### 2. Supabase
1. New project → SQL editor → run `supabase/schema.sql`.
2. Authentication → Providers → **Clerk**: paste the Clerk Frontend API URL.
   This is what makes `auth.jwt() ->> 'sub'` return the Clerk user id.
3. Run the three `update public.profiles set role = …` statements at the bottom
   of the schema **after** sohaib_op, syed and sharjeel7 have signed in once.

### 3. Clerk
1. Create the application, enable Google + email/password.
2. Turn on email verification — Clerk sends it itself until Resend is wired.
3. Copy the publishable key into the frontend, the secret key into Supabase
   Edge Function secrets.
4. Add `chatbox.dpdns.org` to Clerk's allowed origins.

### 4. Resend
1. Verify `dpdns.org` (or your sending domain) in Resend → DNS records go into
   Cloudflare.
2. Create an API key, store it as a Supabase secret: `supabase secrets set RESEND_API_KEY=…`
3. Deploy: `supabase functions deploy resend-send --no-verify-jwt`
   (the function verifies the Clerk session itself).

### 5. Observability
- **PostHog**: create a project, copy the project API key (starts `phc_`), load
  `posthog-js` with it. Public by design — safe in the bundle.
- **Sentry**: create a project, copy the DSN, init `@sentry/browser` in the app
  entry. DSN is public by design.
- **UptimeRobot**: monitor `https://chatbox.dpdns.org` (HTTP(s), 1 min) plus a
  keyword monitor on the login page.

## Client-side cutover order (suggested)

1. **Auth only** — Clerk sign-in on a branch; keep Firestore reads working by
   writing a `profiles` row keyed by the Clerk id and mirroring the old `uid`.
2. **Reads** — swap `getDoc/getDocs/onSnapshot` for Supabase `.from()` calls
   behind one `data/` adapter module, so call sites don't change twice.
3. **Writes** — messages, friends, groups.
4. **Delete Firebase** once nothing imports it.

## Verified status (17 Nov 2026)

| Service | State | Evidence |
|---|---|---|
| **Supabase** | live — schema applied, RLS on | project `uqwfppbgvsjjxwqkjdcv` (`ChatBox`, ap-northeast-1, ACTIVE_HEALTHY); 10 tables; anonymous key returns no rows on every table |
| **Sentry** | live on the Firebase site | project `chatbox-web`, first event received, release `chatbox@61` |
| **PostHog** | live on the Firebase site | project 741410, key in `js/observability.js`, loaded by index/chat/admin |
| **Resend** | account ready, **no domain** | domain list is empty — needs `chatbox.dpdns.org` verified first |
| **Clerk** | **not created** | no application, no keys anywhere in the repo |
| **Cloudflare** | **token unusable here** | API returns 403 `9109 Cannot use the access token from location` (IP-locked) |
| **DigitalPlat** | **not registered** | no connector; must be requested in their dashboard |
| **UptimeRobot** | **not configured** | no connector; no monitors exist |

The live site still runs on Firebase. Nothing in `migration/` is served to users.

### Fixed 17 Nov
`groups_select` and `group_members_select` each selected `group_members`, so
PostgreSQL aborted every groups query with `42P17 infinite recursion detected
in policy`. Membership is now read through the SECURITY DEFINER helpers
`is_group_member(uuid)` and `is_group_creator(uuid)`; the live database and
`schema.sql` both carry the fix, and anonymous reads return `[]` on all tables.

## Verified status (17 Nov 2026, later)

| Service | State | Evidence |
|---|---|---|
| **Supabase** | live — schema applied, RLS on | project `uqwfppbgvsjjxwqkjdcv`; 10 tables; anon key returns `[]` everywhere; group-recursion bug fixed |
| **Sentry** | live on the Firebase site | project `chatbox-web`, events received, release `chatbox@61` |
| **PostHog** | live on the Firebase site | project 741410, loaded by index/chat/admin |
| **Clerk** | app exists, **widget verified working** | app `app_3JS00A1oKwM7I4P5GCT6kZryvTV`, dev instance `big-satyr-2688.clerk.accounts.dev`; sign-in widget mounted with Google + email/password + sign-up |
| **UptimeRobot** | monitor live | `saschatbox.web.app` every 5 min, e-mail alerts to ailliahaider702@gmail.com, monitor `804705726` |
| **Resend** | account ready, **no domain** | domain list empty |
| **Cloudflare** | token works, **zero zones** | `CLOUDFLARE_LIST_ZONES` → success, `total_count: 0` |
| **DigitalPlat** | **not registered** | dashboard shows the sign-in page — needs the owner's login |

Keys for Clerk + Supabase are in `migration/.env.local` (mode 600, `.env*` is git-ignored).

**Open blockers, in order:** 1) **DigitalPlat account verification** — `chatbox.dpdns.org` shows
"Free Domain available" but the Register flow never completes (the section is flagged
"Account verification required" and the Check-availability button stays disabled); domains: 0.
2) Add the zone in Cloudflare (the API connector can read zones but cannot create one) and
set its nameservers at DigitalPlat. 3) Verify the domain in Resend. 4) Code cutover. 5) Remove Firebase.

### Clerk ↔ Supabase: do NOT use a JWT template
Clerk's Supabase JWT template is **deprecated** (April 2025). The supported path is the native
integration, which is now **Enabled** (Clerk → `dashboard.clerk.com/setup/supabase` →
"Activate Supabase integration"). It adds `"role": "authenticated"` to every session token and
Supabase verifies it against Clerk's JWKS, so no template, signing key or shared secret is needed.
Verified: JWKS `https://big-satyr-2688.clerk.accounts.dev/.well-known/jwks.json` returns one
RSA/RS256 key and its issuer matches the domain registered in Supabase Third-Party Auth
(status **ENABLED**). Passing a Clerk UI form that demands a "Signing key" means the deprecated
template screen was opened by mistake — leave it alone.

Client usage: pass the Clerk session token straight to Supabase —
`createClient(url, anonKey, { accessToken: async () => (await window.Clerk.session.getToken()) })`.
Cloudflare token now works (the IP restriction was cleared). Clerk is already registered in
Supabase → Authentication → Third-Party Auth as `https://big-satyr-2688.clerk.accounts.dev`,
status **ENABLED**.
The Clerk instance is a **development** instance — create a production instance and attach the
real domain before going live with it.

## Things that must not happen

- Never put `SUPABASE_SERVICE_ROLE_KEY`, `CLERK_SECRET_KEY` or `RESEND_API_KEY`
  in the browser bundle or in chat. Only publishable/anon keys belong client-side.
- Never disable RLS to "make it work" — every policy above assumes it is on.
- Do not point the live domain at the new stack until sign-in, messaging and
  group chat all pass on the preview URL.
