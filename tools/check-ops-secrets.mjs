#!/usr/bin/env node
/* tools/check-ops-secrets.mjs — is each Operations key actually working?
 *
 * api/ops.js reports a service as `unconfigured` when its variable is absent,
 * and as a vendor error when the variable is present but rejected. In the
 * admin panel both look like a grey or red card, and a key with the wrong
 * scope looks exactly like a key that was never created. This asks each
 * service directly, read-only, and says which it is:
 *
 *   valid    the service accepted the key
 *   expired  the service says the key has expired
 *   invalid  the service rejected the key (wrong scope, revoked, wrong account)
 *   absent   nothing stored yet — the expected state before a service is set up
 *   error    the service could not be reached, so the key is untested
 *
 * It prints no key material: file names, a status and the vendor's own
 * one-line reason only. Exit code is 1 when any key is invalid, expired or
 * untested, so it can gate a deploy; absent keys are not a failure.
 *
 * Run:  node tools/check-ops-secrets.mjs
 */
import { existsSync, readFileSync } from "node:fs";

const clean = (value) => String(value || "").replace(/\/+$/, "");
const POSTHOG_HOST = clean(process.env.POSTHOG_HOST) || "https://us.posthog.com";
const POSTHOG_PROJECT = process.env.POSTHOG_PROJECT_ID || "741410";
const SENTRY_BASE = clean(process.env.SENTRY_BASE_URL) || "https://de.sentry.io";
const SENTRY_ORG = process.env.SENTRY_ORG_SLUG || "chatbox-uh";
const SENTRY_PROJECT = process.env.SENTRY_PROJECT_SLUG || "chatbox-web";
const CLOUDFLARE_ZONE = process.env.CLOUDFLARE_ZONE_ID || "3629e3d0d950f361bc06e341f90ecc10";
const CLOUDFLARE_ZONE_NAME = process.env.CLOUDFLARE_ZONE_NAME || "chatbox.dpdns.org";
const UPTIMEROBOT_API = "https://api.uptimerobot.com/v2/getMonitors";

const VALID = (detail) => ({ status: "valid", detail });

/* Every vendor wraps its reason differently — Sentry uses detail, UptimeRobot
   error.message, Cloudflare errors[].message, PostHog detail again — so the
   message is lifted out of the JSON instead of dumping the whole body at the
   reader. "expired" is only claimed when the service itself says so. */
function vendorReason(text) {
  const raw = String(text || "").trim();
  if (!raw) return "";
  try {
    const body = JSON.parse(raw);
    const first =
      (body && body.errors && body.errors[0] && body.errors[0].message) ||
      (body && body.error && body.error.message) ||
      (body && body.detail) ||
      (body && body.message) ||
      (typeof body === "string" ? body : "");
    if (first) return String(first).replace(/\s+/g, " ").slice(0, 120);
  } catch (_) { /* not JSON: fall through to the raw line */ }
  return raw.replace(/\s+/g, " ").slice(0, 120);
}

/* 401 is a rejected key, 403 is usually a key that exists but may not do this.
   Some vendors (UptimeRobot) answer 200 and put the refusal in the body, so a
   non-error status is worded as an API refusal rather than "HTTP 200". */
function rejected(httpStatus, text) {
  const reason = vendorReason(text);
  const where = Number(httpStatus) >= 400 ? `HTTP ${httpStatus}` : "API refusal";
  if (/\bexpired\b/i.test(reason)) return { status: "expired", detail: reason };
  if (/\bscope\b|permission/i.test(reason)) return { status: "invalid", detail: "wrong scope · " + reason };
  return { status: "invalid", detail: `rejected (${where})${reason ? " · " + reason : ""}` };
}

async function request(url, init) {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(9000) });
    return { res, text: await res.text() };
  } catch (error) {
    return { failure: String((error && error.message) || error) };
  }
}

/* ── the probes ──────────────────────────────────────────────
   Each one calls the same endpoint api/ops.js calls on its normal path, so a
   green row here means the panel's card will light up. None of them writes.
   Groq is the exception: it has no card, it is Chatter's model key, and a
   rejected key there is just as invisible on a screen. */

async function probePostHog(key) {
  const { res, text, failure } = await request(`${POSTHOG_HOST}/api/projects/${POSTHOG_PROJECT}/query/`, {
    method: "POST",
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify({ query: { kind: "HogQLQuery", query: "select 1" } }),
  });
  if (failure) return { status: "error", detail: `could not reach ${POSTHOG_HOST} · ${failure}` };
  if (res.ok) return VALID(`HogQL query allowed · project ${POSTHOG_PROJECT}`);
  return rejected(res.status, text);
}

async function probeSentry(key) {
  const base = `${SENTRY_BASE}/api/0/projects/${encodeURIComponent(SENTRY_ORG)}/${encodeURIComponent(SENTRY_PROJECT)}`;
  const { res, text, failure } = await request(`${base}/issues/?limit=1&query=${encodeURIComponent("is:unresolved")}`, {
    headers: { Authorization: "Bearer " + key },
  });
  if (failure) return { status: "error", detail: `could not reach ${SENTRY_BASE} · ${failure}` };
  if (res.ok) {
    let count = 0;
    try { count = (JSON.parse(text) || []).length; } catch (_) {}
    /* Resolving an issue needs event:write, which this read-only check cannot
       prove without changing something. Say so instead of implying it. */
    return { status: "valid", detail: `issue read works · ${SENTRY_ORG}/${SENTRY_PROJECT} · ${count ? "unresolved issues present" : "none unresolved"} · write scope untested` };
  }
  return rejected(res.status, text);
}

async function probeCloudflare(key) {
  const { res, text, failure } = await request(`https://api.cloudflare.com/client/v4/zones/${CLOUDFLARE_ZONE}`, {
    headers: { Authorization: "Bearer " + key },
  });
  if (failure) return { status: "error", detail: "could not reach api.cloudflare.com · " + failure };
  let body = null;
  try { body = JSON.parse(text); } catch (_) {}
  const errors = (body && body.errors) || [];
  const first = errors[0] ? String(errors[0].message || "") : String(text || "").slice(0, 110);
  if (res.ok && body && body.success) return VALID(`zone read works · ${CLOUDFLARE_ZONE_NAME} (${(body.result && body.result.status) || "unknown"})`);
  /* 9109 = the token is real but not allowed this zone; 10000 = not authenticated. */
  if (errors.some((e) => Number(e.code) === 9109)) return { status: "invalid", detail: "token lacks access to zone " + CLOUDFLARE_ZONE_NAME + " · " + first };
  return rejected(res.status, text);
}

async function probeUptimeRobot(key) {
  const { res, text, failure } = await request(UPTIMEROBOT_API, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ api_key: key, format: "json" }).toString(),
  });
  if (failure) return { status: "error", detail: "could not reach api.uptimerobot.com · " + failure };
  let body = null;
  try { body = JSON.parse(text); } catch (_) {}
  if (res.ok && body && body.stat === "ok") {
    const monitors = body.monitors || [];
    const paused = monitors.filter((m) => Number(m.status) === 0).length;
    return VALID(`${monitors.length} monitor${monitors.length === 1 ? "" : "s"}${paused ? ` · ${paused} paused` : ""}`);
  }
  const message = String((body && body.error && body.error.message) || text || "").slice(0, 120);
  return rejected(res.status, message);
}

async function probeGroq(key) {
  const { res, text, failure } = await request("https://api.groq.com/openai/v1/models", {
    headers: { Authorization: "Bearer " + key },
  });
  if (failure) return { status: "error", detail: "could not reach api.groq.com · " + failure };
  if (res.ok) {
    let names = [];
    try { names = ((JSON.parse(text) || {}).data || []).map((m) => m.id); } catch (_) {}
    const wanted = ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b"].filter((m) => names.includes(m));
    return VALID(wanted.length ? `key accepted · ${wanted.join(", ")} available` : `key accepted · ${names.length} models listed`);
  }
  return rejected(res.status, text);
}

const CHECKS = [
  { service: "PostHog", file: "secrets/posthog.key", variable: "POSTHOG_API_KEY", probe: probePostHog },
  { service: "Sentry", file: "secrets/sentry.token", variable: "SENTRY_AUTH_TOKEN", probe: probeSentry },
  { service: "Cloudflare", file: "secrets/cloudflare.token", variable: "CLOUDFLARE_API_TOKEN", probe: probeCloudflare },
  { service: "UptimeRobot", file: "secrets/uptimerobot.key", variable: "UPTIMEROBOT_API_KEY", probe: probeUptimeRobot },
  { service: "Groq (Chatter)", file: "secrets/groq.key", variable: "GROQ_API_KEY", probe: probeGroq },
];

function readKey(file) {
  if (!existsSync(file)) return { absent: "file does not exist" };
  const value = readFileSync(file, "utf8").trim();
  if (!value) return { absent: "file is empty" };
  return { value };
}

const rows = [];
for (const check of CHECKS) {
  const stored = readKey(check.file);
  const result = stored.absent
    ? { status: "absent", detail: stored.absent }
    : await check.probe(stored.value);
  rows.push({ ...check, ...result, length: stored.value ? stored.value.length : 0 });
}

const width = (list, pick) => Math.max(...list.map((r) => pick(r).length));
const wService = width(rows, (r) => r.service);
const wFile = width(rows, (r) => r.file);
const wStatus = width(rows, (r) => r.status);

console.log("Operations key check — reads secrets/*, calls each service, writes nothing\n");
for (const row of rows) {
  console.log(
    `  ${row.service.padEnd(wService)}  ${row.file.padEnd(wFile)}  ${row.status.padEnd(wStatus)}  ${row.detail}`
  );
}

const count = (status) => rows.filter((r) => r.status === status).length;
const broken = count("invalid") + count("expired") + count("error");
console.log("");
console.log(
  `  ${count("valid")} valid · ${count("expired")} expired · ${count("invalid")} invalid · ${count("absent")} absent · ${count("error")} untested`
);
const absent = rows.filter((r) => r.status === "absent");
if (absent.length) {
  console.log(
    `  ${absent.map((r) => r.variable).join(", ")} not set yet — this is the expected "not connected" state, not a fault.`
  );
  console.log("  Where to create each one: secrets/README.md");
}
if (broken) {
  console.log("  A key that is present but rejected makes its card red in the admin panel; a missing one only greys it out.");
}

process.exitCode = broken ? 1 : 0;
