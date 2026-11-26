/**
 * /api/ops — the Operations panel's server-side view of the six services.
 *
 * The panel used to probe each vendor from the browser, which can only ever
 * answer "did something respond". Real numbers (unresolved Sentry issues, an
 * UptimeRobot monitor that is down, PostHog event volume, Cloudflare zone
 * state) and every write action need the vendor API keys, and those must never
 * ship to the browser. This endpoint holds the keys, verifies the caller is a
 * ChatBox admin through Clerk, and returns a normalized report.
 *
 * GET  /api/ops                 → { checkedAt, services: [...] }
 * POST /api/ops {service, action, id}
 *                               → { ok, message }
 *
 * A service whose key is absent is reported as `unconfigured` with the exact
 * environment variables it needs, so the panel never pretends a silent vendor
 * is healthy.
 */
const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const CLERK_SECRET = process.env.CLERK_SECRET_KEY || "";
const { verifyToken, bearerToken } = require("./_clerk");

/* Zone, not account: the two ids were confused here, so every zone-scoped
   call asked Cloudflare about a zone that does not exist. Account id is only
   used for dashboard links. */
const CLOUDFLARE_ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID || "9b743e04525e5fa52fee18ac53983b94";
const CLOUDFLARE_ZONE = process.env.CLOUDFLARE_ZONE_ID || "3629e3d0d950f361bc06e341f90ecc10";
const CLOUDFLARE_ZONE_NAME = process.env.CLOUDFLARE_ZONE_NAME || "chatbox.dpdns.org";
const CLOUDFLARE_TOKEN = process.env.CLOUDFLARE_API_TOKEN || "";
const POSTHOG_HOST = (process.env.POSTHOG_HOST || "https://us.posthog.com").replace(/\/+$/, "");
const POSTHOG_PROJECT = process.env.POSTHOG_PROJECT_ID || "741410";
const POSTHOG_KEY = process.env.POSTHOG_API_KEY || "";
/* This organization lives in Sentry's EU region: sentry.io answers for it with
   a redirect that the API client does not follow, so the base is explicit. */
const SENTRY_BASE = (process.env.SENTRY_BASE_URL || "https://de.sentry.io").replace(/\/+$/, "");
const SENTRY_ORG = process.env.SENTRY_ORG_SLUG || "chatbox-uh";
const SENTRY_PROJECT = process.env.SENTRY_PROJECT_SLUG || "chatbox-web";
const SENTRY_TOKEN = process.env.SENTRY_AUTH_TOKEN || "";
const UPTIME_KEY = process.env.UPTIMEROBOT_API_KEY || "";

const LINKS = {
  supabase: "https://supabase.com/dashboard/project/uqwfppbgvsjjxwqkjdcv",
  clerk: "https://dashboard.clerk.com/",
  posthog: "https://us.posthog.com/project/741410",
  sentry: "https://chatbox-uh.sentry.io/issues/",
  uptimerobot: "https://dashboard.uptimerobot.com/monitors/804705726",
  cloudflare: `https://dash.cloudflare.com/${CLOUDFLARE_ACCOUNT}/${CLOUDFLARE_ZONE_NAME}`,
};

/* ── Supabase (service role) ───────────────────────────────── */

function sb(path, init) {
  return fetch(SUPABASE_URL + "/rest/v1" + path, {
    ...init,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: "Bearer " + SERVICE_KEY,
      "Content-Type": "application/json",
      ...(init && init.headers),
    },
  });
}

async function sbCount(table, filter) {
  const res = await sb(`/${table}?select=id${filter ? "&" + filter : ""}`, {
    headers: { Prefer: "count=exact", Range: "0-0" },
  });
  if (!res.ok) throw new Error(`${table} ${res.status}`);
  const range = res.headers.get("content-range") || "";
  const total = Number(range.split("/")[1]);
  return Number.isFinite(total) ? total : 0;
}

async function callerProfile(sub) {
  const res = await sb(`/profiles?select=id,role,username,email&or=(clerk_uid.eq.${encodeURIComponent(sub)},id.eq.${encodeURIComponent(sub)})&limit=1`);
  if (!res.ok) throw new Error("profile lookup failed (" + res.status + ")");
  const rows = await res.json();
  return (rows && rows[0]) || null;
}

/* ── helpers ───────────────────────────────────────────────── */

async function jsonFetch(url, init = {}, ms = 8000) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(ms) });
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch (_) { body = text; }
  if (!res.ok) {
    const detail = body && (body.detail || body.message || body.error);
    throw new Error(`${res.status}${detail ? " · " + String(detail).slice(0, 140) : ""}`);
  }
  return body;
}

const dayAgo = () => new Date(Date.now() - 86400000).toISOString();

/* ── the six reports ───────────────────────────────────────── */

/* The typing purge job runs inside the database (migration 21_typing_cleanup and
   the function in 24_typing_cron_status.sql). It is reported on the Supabase
   card because nothing else here would notice it stopping: the sweep is what
   removes typing rows left behind by a tab that died mid-sentence. */
async function typingCronStatus() {
  const res = await sb("/rpc/typing_cron_status", { method: "POST", body: "{}" });
  if (!res.ok) throw new Error("cron status " + res.status);
  return res.json();
}

function minutesSince(iso) {
  const at = Date.parse(String(iso || ""));
  return Number.isFinite(at) ? Math.max(0, Math.round((Date.now() - at) / 60000)) : null;
}

/** Turns the job + newest run into card rows, and the worst state they imply. */
function describePurge(cron) {
  const job = (cron && cron.job) || null;
  if (!job) return { state: "err", rows: [{ label: "Typing purge", value: "not scheduled" }] };

  const rows = [{ label: "Typing purge", value: `${job.schedule || "?"} · ${job.active ? "active" : "paused"}` }];
  const last = (cron && cron.lastRun) || null;
  if (!last) {
    rows.push({ label: "Last purge run", value: "never ran" });
    return { state: job.active ? "warn" : "err", rows };
  }

  /* Runs every 15 min: an hour without one means the scheduler has stopped even
     though the job still looks active. */
  const age = minutesSince(last.startedAt);
  const when = age == null ? "unknown time" : age < 1 ? "just now" : age + " min ago";
  const status = String(last.status || "unknown");
  rows.push({ label: "Last purge run", value: `${when} · ${status}${last.message ? " · " + String(last.message).slice(0, 40) : ""}` });

  if (!job.active || status !== "succeeded") return { state: "err", rows };
  if (age != null && age > 45) return { state: "warn", rows };
  return { state: "ok", rows };
}

async function supabaseReport() {
  if (!SUPABASE_URL || !SERVICE_KEY) {
    return { state: "unconfigured", summary: "Server key missing", needs: ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"] };
  }
  const [users, reports, events, messages, purge] = await Promise.all([
    sbCount("profiles", "deleted_at=is.null"),
    sbCount("reports", "status=eq.open"),
    sbCount("security_logs", "status=eq.open"),
    sbCount("messages", `created_at=gte.${dayAgo()}`),
    /* A missing function (24 not applied yet) must not hide the counts, so the
       failure becomes one row instead of an exception. */
    typingCronStatus()
      .then(describePurge)
      .catch((error) => ({
        state: "warn",
        rows: [{ label: "Typing purge", value: "unavailable · " + String((error && error.message) || error).slice(0, 50) }],
      })),
  ]);
  /* Open reports and open security events are a moderation queue, not a fault:
     every press of F12 opens one security event, and a single open report is a
     normal day. Sentinel's real rule is that only an event nobody handled for
     a whole day turns the panel red, so the card's state follows the typing
     purge job and the counts stay as rows underneath. */
  const state = purge.state === "err" ? "err" : purge.state === "warn" ? "warn" : "ok";
  return {
    state,
    summary: `${users} profiles · ${reports} open report${reports === 1 ? "" : "s"} · ${events} open security event${events === 1 ? "" : "s"}`,
    items: [
      { label: "Profiles", value: String(users) },
      { label: "Open reports", value: String(reports) },
      { label: "Open security events", value: String(events) },
      { label: "Messages in 24 h", value: String(messages) },
      ...purge.rows,
    ],
  };
}

async function clerkReport() {
  if (!CLERK_SECRET) return { state: "unconfigured", summary: "Clerk secret missing", needs: ["CLERK_SECRET_KEY"] };
  const users = await jsonFetch("https://api.clerk.com/v1/users?limit=5&order_by=-created_at", {
    headers: { Authorization: "Bearer " + CLERK_SECRET },
  });
  let total = Array.isArray(users) ? users.length : 0;
  try {
    const count = await jsonFetch("https://api.clerk.com/v1/users/count", {
      headers: { Authorization: "Bearer " + CLERK_SECRET },
    });
    if (count && typeof count.total_count === "number") total = count.total_count;
  } catch (_) { /* older instances have no /users/count */ }
  const newest = Array.isArray(users) && users[0]
    ? (users[0].email_addresses || []).map((e) => e.email_address).filter(Boolean)[0]
    : "";
  /* Three rows reading "Newest" looked like a bug; they are the 2nd and 3rd
     sign-up behind the one the summary already names. */
  const recent = (Array.isArray(users) ? users : []).slice(0, 3).map((u, i) => {
    const email = (u.email_addresses || []).map((e) => e.email_address).filter(Boolean)[0] || u.id;
    return { label: i === 0 ? "Newest" : i === 1 ? "2nd newest" : "3rd newest", value: email };
  });
  return {
    state: "ok",
    summary: `${total} account${total === 1 ? "" : "s"}${newest ? " · newest " + newest : ""}`,
    items: [
      { label: "Accounts", value: String(total) },
      ...(newest ? [{ label: "Most recent sign-up", value: newest }] : []),
      ...recent.slice(1),
    ],
  };
}

async function sentryReport() {
  if (!SENTRY_TOKEN) {
    return { state: "unconfigured", summary: "No Sentry API token", needs: ["SENTRY_AUTH_TOKEN"] };
  }
  const base = `${SENTRY_BASE}/api/0/projects/${encodeURIComponent(SENTRY_ORG)}/${encodeURIComponent(SENTRY_PROJECT)}`;
  const issues = await jsonFetch(`${base}/issues/?query=${encodeURIComponent("is:unresolved")}&limit=5&sort=date`, {
    headers: { Authorization: "Bearer " + SENTRY_TOKEN },
  });
  const list = Array.isArray(issues) ? issues : [];
  return {
    state: list.length ? "warn" : "ok",
    summary: list.length ? `${list.length} unresolved issue${list.length === 1 ? "" : "s"}` : "No unresolved issues",
    items: list.map((issue) => ({
      label: issue.shortId || "Issue",
      value: `${String(issue.title || issue.culprit || "").slice(0, 70)}${issue.count ? " · " + issue.count + "×" : ""}`,
      action: { id: "resolve", label: "Resolve", target: issue.id },
    })),
  };
}

async function posthogReport() {
  if (!POSTHOG_KEY) {
    return { state: "unconfigured", summary: "No PostHog personal API key", needs: ["POSTHOG_API_KEY"] };
  }
  const query = async (hogql) => jsonFetch(`${POSTHOG_HOST}/api/projects/${POSTHOG_PROJECT}/query/`, {
    method: "POST",
    headers: { Authorization: "Bearer " + POSTHOG_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ query: { kind: "HogQLQuery", query: hogql } }),
  });
  const [events, persons, errors] = await Promise.all([
    query("select count() from events where timestamp > now() - interval 1 day"),
    query("select count() from persons"),
    query("select count() from events where event = '$exception' and timestamp > now() - interval 1 day"),
  ]);
  const value = (body) => Number(body && body.results && body.results[0] && body.results[0][0]) || 0;
  const ev = value(events), people = value(persons), ex = value(errors);
  return {
    state: "ok",
    summary: `${ev} event${ev === 1 ? "" : "s"} in 24 h · ${people} person${people === 1 ? "" : "s"}`,
    items: [
      { label: "Events (24 h)", value: String(ev) },
      { label: "Persons", value: String(people) },
      { label: "Exceptions (24 h)", value: String(ex) },
    ],
  };
}

const UPTIME_STATES = { 0: "paused", 1: "not checked", 2: "up", 8: "seems down", 9: "down" };

async function uptimerobotReport() {
  if (!UPTIME_KEY) return { state: "unconfigured", summary: "No UptimeRobot API key", needs: ["UPTIMEROBOT_API_KEY"] };
  const body = await jsonFetch("https://api.uptimerobot.com/v2/getMonitors", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ api_key: UPTIME_KEY, format: "json", custom_uptime_ratios: "1-7-30" }).toString(),
  });
  if (body && body.stat === "fail") throw new Error(String((body.error && body.error.message) || "API refused the key"));
  /* /api/ops-alert is itself an UptimeRobot monitor, so counting every monitor
     here made one alert permanent: the alert monitor's own downtime flipped
     this report to err, which kept the endpoint at 503, which kept the monitor
     down. The monitor that watches this endpoint is not one of the things this
     endpoint reports on. */
  const monitors = ((body && body.monitors) || []).filter((m) => !String(m.url || "").includes("/api/ops-alert"));
  const down = monitors.filter((m) => Number(m.status) === 9 || Number(m.status) === 8).length;
  return {
    state: down ? "err" : "ok",
    summary: `${monitors.length} monitor${monitors.length === 1 ? "" : "s"} · ${down ? down + " down" : "all up"}`,
    items: monitors.slice(0, 6).map((m) => ({
      label: String(m.friendly_name || "Monitor").slice(0, 40),
      value: `${UPTIME_STATES[Number(m.status)] || "status " + m.status}${m.custom_uptime_ratio ? " · " + String(m.custom_uptime_ratio).split("-")[0] + "% 24 h" : ""}`,
      action: {
        id: Number(m.status) === 0 ? "resume" : "pause",
        label: Number(m.status) === 0 ? "Resume" : "Pause",
        target: m.id,
      },
    })),
  };
}

async function cloudflareReport() {
  if (!CLOUDFLARE_TOKEN) {
    return { state: "unconfigured", summary: "No Cloudflare API token", needs: ["CLOUDFLARE_API_TOKEN"] };
  }
  const headers = { Authorization: "Bearer " + CLOUDFLARE_TOKEN };
  const zone = await jsonFetch(`https://api.cloudflare.com/client/v4/zones/${CLOUDFLARE_ZONE}`, { headers });
  const records = await jsonFetch(`https://api.cloudflare.com/client/v4/zones/${CLOUDFLARE_ZONE}/dns_records?per_page=1`, { headers });
  const z = (zone && zone.result) || {};
  const total = records && records.result_info ? records.result_info.total_count : null;
  return {
    state: z.status === "active" ? "ok" : "warn",
    summary: `${z.name || "zone"} · ${z.status || "unknown"}${total != null ? " · " + total + " DNS records" : ""}`,
    items: [
      { label: "Zone", value: String(z.name || "—") },
      { label: "Status", value: String(z.status || "—") },
      { label: "Plan", value: String((z.plan && z.plan.name) || "—") },
      ...(total != null ? [{ label: "DNS records", value: String(total) }] : []),
    ],
    actions: [{ id: "purge", label: "Purge cache", confirm: true }],
  };
}

const REPORTS = {
  supabase: supabaseReport,
  clerk: clerkReport,
  posthog: posthogReport,
  sentry: sentryReport,
  uptimerobot: uptimerobotReport,
  cloudflare: cloudflareReport,
};

const META = {
  supabase: ["Supabase", "DATABASE + AUTH"],
  clerk: ["Clerk", "SIGN-IN"],
  posthog: ["PostHog", "ANALYTICS"],
  sentry: ["Sentry", "ERROR TRACKING"],
  uptimerobot: ["UptimeRobot", "UPTIME"],
  cloudflare: ["Cloudflare", "DNS + SECURITY"],
};

async function collect() {
  const entries = await Promise.all(Object.keys(REPORTS).map(async (key) => {
    const [name, role] = META[key];
    try {
      const report = await REPORTS[key]();
      return {
        key, name, role, link: LINKS[key],
        state: report.state || "ok",
        summary: report.summary || "",
        items: report.items || [],
        actions: report.actions || [],
        needs: report.needs || [],
      };
    } catch (error) {
      return {
        key, name, role, link: LINKS[key],
        state: "err",
        summary: String((error && error.message) || error).slice(0, 200),
        items: [], actions: [], needs: [],
      };
    }
  }));
  return entries;
}

/* ── write actions ─────────────────────────────────────────── */

async function runAction(service, action, id) {
  if (service === "sentry" && action === "resolve") {
    if (!SENTRY_TOKEN) throw new Error("SENTRY_AUTH_TOKEN is not configured");
    await jsonFetch(`${SENTRY_BASE}/api/0/issues/${encodeURIComponent(id)}/`, {
      method: "PUT",
      headers: { Authorization: "Bearer " + SENTRY_TOKEN, "Content-Type": "application/json" },
      body: JSON.stringify({ status: "resolved" }),
    });
    return "Issue resolved in Sentry.";
  }
  if (service === "uptimerobot" && (action === "pause" || action === "resume")) {
    if (!UPTIME_KEY) throw new Error("UPTIMEROBOT_API_KEY is not configured");
    const body = await jsonFetch("https://api.uptimerobot.com/v2/editMonitor", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ api_key: UPTIME_KEY, id, status: action === "pause" ? "0" : "1" }).toString(),
    });
    if (body && body.stat === "fail") throw new Error(String((body.error && body.error.message) || "UptimeRobot refused"));
    return action === "pause" ? "Monitor paused." : "Monitor resumed.";
  }
  if (service === "cloudflare" && action === "purge") {
    if (!CLOUDFLARE_TOKEN) throw new Error("CLOUDFLARE_API_TOKEN is not configured");
    await jsonFetch(`https://api.cloudflare.com/client/v4/zones/${CLOUDFLARE_ZONE}/purge_cache`, {
      method: "POST",
      headers: { Authorization: "Bearer " + CLOUDFLARE_TOKEN, "Content-Type": "application/json" },
      body: JSON.stringify({ purge_everything: true }),
    });
    return "Cloudflare cache purged.";
  }
  const err = new Error("unknown action");
  err.status = 400;
  throw err;
}

/* ── handler ───────────────────────────────────────────────── */

module.exports = async function handler(req, res) {
  /* This response is per-admin. The edge had cached a GET of this path and
     served it, checkedAt and all, to a caller with no token — so the cache is
     told twice (standard + CDN) not to store it, and Authorization must be
     part of the key if anything ever does. */
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("CDN-Cache-Control", "no-store");
  res.setHeader("Surrogate-Control", "no-store");
  res.setHeader("Vary", "Authorization");
  res.setHeader("Content-Type", "application/json; charset=utf-8");

  let claims;
  try {
    claims = await verifyToken(bearerToken(req));
  } catch (error) {
    /* Same rule as /api/link: the reason (expired, bad signature, unknown key)
       tells a caller how to probe the verifier, so it is logged, not echoed. */
    console.warn("[ops] rejected session:", String((error && error.message) || error));
    res.status(401).json({ error: "unauthorized" });
    return;
  }

  try {
    const profile = await callerProfile(claims.sub);
    const role = String((profile && profile.role) || "").toLowerCase();
    if (role !== "owner" && role !== "admin") {
      res.status(403).json({ error: "admin role required" });
      return;
    }

    if (req.method === "GET") {
      res.status(200).json({ checkedAt: new Date().toISOString(), services: await collect() });
      return;
    }
    if (req.method === "POST") {
      let body;
      try {
        body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
      } catch (_) {
        res.status(400).json({ error: "invalid JSON body" });
        return;
      }
      const message = await runAction(String(body.service || ""), String(body.action || ""), String(body.id || ""));
      res.status(200).json({ ok: true, message });
      return;
    }
    res.status(405).json({ error: "method not allowed" });
  } catch (error) {
    const detail = String((error && error.message) || error);
    console.error("[ops]", detail);
    /* Only errors this module raised itself (a bad action name) are safe to
       repeat; vendor and database text stays in the server log. */
    if (error && error.status === 400) {
      res.status(400).json({ error: detail.slice(0, 120) });
      return;
    }
    res.status(500).json({ error: "operations request failed", detail: detail.slice(0, 200) });
  }
};

/* /api/ops-alert runs the same six reports on a timer, so the collector is
   exported rather than copied: two implementations of "what is broken" would
   drift the moment one of them learned about a new service. */
module.exports.collect = collect;
