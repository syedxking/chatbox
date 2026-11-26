/**
 * /api/ops-alert — the scheduled half of the Operations panel.
 *
 * /api/ops only runs when an admin opens the page, so a failing service waits
 * for someone to look. This endpoint runs on a timer instead: it reuses the
 * same six reports and answers with a status code a monitor can watch.
 *
 *   200  { state: "ok",    services: [...] }   nothing is in `err`
 *   503  { state: "alert", services: [...], newlyDown: [...] }
 *
 * 503 rather than 200-with-a-flag is deliberate: the scheduler is an
 * UptimeRobot HTTP monitor, and UptimeRobot already knows how to alert on a
 * non-200 *transition* and to send the recovery notice. That gives "only fire
 * when a service flips to err" without inventing a second pager.
 *
 * Email is the second channel and is only sent for services that were not
 * already failing in the previous run (see ops_alert_state, migration 26), so
 * a service that stays broken does not mail every five minutes.
 *
 * Auth: `?token=` or `Authorization: Bearer …` must equal OPS_ALERT_TOKEN. The
 * response describes the admin's own infrastructure, so it is never public.
 */
const { collect } = require("./ops");

const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const ALERT_TOKEN = process.env.OPS_ALERT_TOKEN || "";
const RESEND_KEY = process.env.RESEND_API_KEY || "";
const ALERT_TO = process.env.OPS_ALERT_TO || "ailliahaider702@gmail.com";
const ALERT_FROM = process.env.OPS_ALERT_FROM || "ChatBox Ops <onboarding@resend.dev>";
const PANEL = "https://chatbox.dpdns.org/admin.html";

const crypto = require("crypto");

/** Constant-time compare that does not leak the expected length. */
function tokenMatches(given) {
  if (!ALERT_TOKEN) return false;
  const a = crypto.createHash("sha256").update(String(given || "")).digest();
  const b = crypto.createHash("sha256").update(ALERT_TOKEN).digest();
  return crypto.timingSafeEqual(a, b);
}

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

/** Previous run's states, or null when the table is not there yet. */
async function previousStates() {
  if (!SUPABASE_URL || !SERVICE_KEY) return null;
  try {
    const res = await sb("/ops_alert_state?select=service,state,summary");
    if (!res.ok) return null;
    const rows = await res.json();
    return new Map((Array.isArray(rows) ? rows : []).map((r) => [r.service, r]));
  } catch (_) {
    return null;
  }
}

/**
 * Records what each service is doing right now.
 *
 * `changed_at` means when the state last moved, so it must not be bumped by a
 * run that only confirmed the previous answer — otherwise it is just "last
 * checked" and there is no way to tell a five-minute-old outage from a
 * five-day-old one. The summary is refreshed every run because it carries the
 * numbers (event counts, DNS records) that are expected to move.
 *
 * PostgREST needs one key set per bulk write, so rows split in two: rows whose
 * state changed send `changed_at`, rows that did not simply omit the column and
 * the merge leaves the stored value untouched.
 */
async function saveStates(services, previous, justNotified) {
  if (!SUPABASE_URL || !SERVICE_KEY) return false;
  const now = new Date().toISOString();
  const moved = [];
  const held = [];

  for (const s of services) {
    const prev = previous && previous.get(s.key);
    const summary = String(s.summary || "").slice(0, 300);
    if (!prev || prev.state !== s.state) {
      moved.push({
        service: s.key,
        state: s.state,
        summary,
        changed_at: now,
        /* null here (not omitted) keeps the key set uniform, and clears the
           stamp of the incident that just ended. */
        notified_at: justNotified.has(s.key) ? now : null,
      });
    } else {
      held.push({ service: s.key, state: s.state, summary });
    }
  }

  const upsert = async (rows) => {
    if (!rows.length) return true;
    try {
      const res = await sb("/ops_alert_state?on_conflict=service", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify(rows),
      });
      return res.ok;
    } catch (_) {
      return false;
    }
  };

  const [movedOk, heldOk] = await Promise.all([upsert(moved), upsert(held)]);
  return movedOk && heldOk;
}

async function sendMail(failing) {
  if (!RESEND_KEY) return "skipped — RESEND_API_KEY not set";
  const names = failing.map((s) => s.name).join(", ");
  const lines = failing.map((s) => `${s.name} (${s.role}): ${s.summary || "failed"}\n  ${s.link || ""}`);
  const text = [
    `${names} ${failing.length === 1 ? "is" : "are"} reporting err.`,
    "",
    ...lines,
    "",
    `Checked ${new Date().toISOString()}`,
    `Panel: ${PANEL}`,
    "",
    "Sent once per transition — the next mail for this service waits until it",
    "recovers and fails again.",
  ].join("\n");
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: "Bearer " + RESEND_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: ALERT_FROM,
        to: [ALERT_TO],
        subject: `[ChatBox] ${names} failing`,
        text,
      }),
      signal: AbortSignal.timeout(8000),
    });
    const body = await res.text();
    if (!res.ok) return `failed — ${res.status} ${body.slice(0, 120)}`;
    return "sent";
  } catch (error) {
    return `failed — ${String((error && error.message) || error).slice(0, 120)}`;
  }
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("CDN-Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");

  /* Vercel's own cron sends the secret as a bearer token; the UptimeRobot
     monitor cannot, so the query string is accepted too. Neither value is
     echoed back on failure. */
  const url = new URL(req.url || "/", "https://chatbox.dpdns.org");
  const given = url.searchParams.get("token") || String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!tokenMatches(given)) {
    if (!ALERT_TOKEN) {
      res.status(500).json({ error: "OPS_ALERT_TOKEN is not configured" });
      return;
    }
    res.status(401).json({ error: "unauthorized" });
    return;
  }

  try {
    const services = await collect();
    const failing = services.filter((s) => s.state === "err");
    const before = await previousStates();

    const justNotified = new Set();
    if (failing.length) {
      const fresh = failing.filter((s) => {
        const prev = before && before.get(s.key);
        return !prev || prev.state !== "err";
      });
      if (fresh.length) {
        const mail = await sendMail(fresh);
        if (mail === "sent") fresh.forEach((s) => justNotified.add(s.key));
        console.log("[ops-alert] mail:", mail, "for", fresh.map((s) => s.key).join(","));
      }
    }

    const saved = await saveStates(services, before, justNotified);
    const body = {
      state: failing.length ? "alert" : "ok",
      checkedAt: new Date().toISOString(),
      newlyDown: failing.filter((s) => !before || !before.get(s.key) || before.get(s.key).state !== "err").map((s) => s.key),
      services: services.map((s) => ({ key: s.key, state: s.state, summary: s.summary })),
      stateTable: saved,
    };
    res.status(failing.length ? 503 : 200).json(body);
  } catch (error) {
    const detail = String((error && error.message) || error).slice(0, 200);
    console.error("[ops-alert]", detail);
    /* 503 too: the check itself failing is worth waking someone for. */
    res.status(503).json({ state: "alert", error: "alert check failed", detail });
  }
};
