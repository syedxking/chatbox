# Deploying to Vercel on `chatbox.dpdns.org`

Everything in the repo is ready. Two things cannot be automated from here, and
both are one click each.

## Ready now (verified)

| Check | Result |
|---|---|
| `node build.mjs` | exit 0 — `dist/core.min.js` 157.8 KB, `dist/chat.min.css` 206.7 KB, critical CSS inlined |
| Static serve from repo root | `/`, `/index.html`, `/chat.html`, `/admin.html`, `/404.html` → **200** |
| Every local asset referenced by the four pages | **16/16 exist and serve** |
| `.vercelignore` correctness | only `downloads/*.zip` + `*.tar.gz` are excluded (284 MB) — both now 302-redirect to the Firebase origin so download buttons keep working |
| `vercel.json` | valid; headers (CSP, HSTS, frame-deny) preserved; 2 redirects added |
| Build step on Vercel | none — `package.json` has no `scripts`, so Vercel treats this as a static upload |

### The one command (once a CLI token exists)

```bash
cd /home/omes/Downloads/chatbox
VERCEL_TOKEN=<token> npx --yes vercel@39 deploy --prod \
  --token "$VERCEL_TOKEN" --yes
```

The directory is already linked to project **chatboxpro**
(`prj_rlKyeNRETwlQicgA0liAFeYfwT9I`, team `aillia`), so no prompt appears.
Token: `vercel.com/account/settings/tokens` → name it → scope **aillia** →
expiration **1 Year** → Create. (The token stored by the CLI expired; the
dashboard's token form does not accept scripted input, so this is the manual bit.)

## Manual step 1 — Cloudflare zone (needed before DNS can exist)

The Cloudflare API connector can read zones and write records but **cannot
create a zone**, and the dashboard wizard would not accept scripted clicks.

1. `dash.cloudflare.com` → **Add a site** → `chatbox.dpdns.org` → **Free**.
2. Cloudflare prints two nameservers, e.g. `xxx.ns.cloudflare.com`.
3. Stamp those into DigitalPlat: **My domains → chatbox.dpdns.org → Nameservers
   → custom/external**, replacing `ns1/ns2/ns3.digitalplat.org`.
4. Wait until Cloudflare shows the zone **Active** (`dig NS chatbox.dpdns.org`
   should then answer with the Cloudflare pair).

Current evidence: `dig NS chatbox.dpdns.org @1.1.1.1` → empty, while
`dpdns.org` still delegates to `ns1/ns2/ns3.digitalplat.org`, and
`CLOUDFLARE_LIST_ZONES` returns `total_count: 0`.

## Manual step 2 — the token above

Nothing else is manual except one Firebase console entry, listed below.

## Once those exist, these run without further input

```bash
# 1. attach the domain to the Vercel project
npx vercel@39 domains add chatbox.dpdns.org --token "$VERCEL_TOKEN"

# 2. DNS record at Cloudflare (proxied)
#    CNAME chatbox -> cname.vercel-dns.com   (orange cloud)
```

Then, in order: Vercel issues the certificate → set SSL/TLS **Full (strict)** →
enable **Bot Fight Mode** → add a rate-limit rule on `/chat.html` and
`/admin.html` → re-point the UptimeRobot monitor at `https://chatbox.dpdns.org`
and add a keyword monitor for the login page → verify the sending domain in
Resend (TXT/MX records land in the same zone).

## Do not forget this one (it breaks login, not hosting)

Firebase Auth only accepts sign-ins from **authorized domains**. Until
`chatbox.dpdns.org` is added in *Firebase console → Authentication → Settings →
Authorized domains*, the site will load on the new domain but **Google sign-in
will fail** with `auth/unauthorized-domain`. Add it before announcing the URL.

## After the Vercel cutover, Firebase hosting can be retired

Only after the app itself runs on Clerk + Supabase (see `DATA-LAYER.md`). Pointing
a domain at Vercel does not remove Firebase from the code path.
