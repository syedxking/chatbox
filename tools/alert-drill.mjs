#!/usr/bin/env node
/* tools/alert-drill.mjs — prove, on demand, that a failing ops check pages you.
 *
 * /api/ops-alert is watched by the UptimeRobot monitor "ChatBox ops alerts",
 * and the thing being proved is a transition: monitor up → non-200 → mail, then
 * back to 200 → recovery mail. Doing that by hand (edit the URL, watch, undo,
 * watch again) is a sequence nobody repeats exactly, so this does it in one
 * command and, more importantly, always undoes the one change it makes.
 *
 *   node tools/alert-drill.mjs                    # the default monitor
 *   node tools/alert-drill.mjs --timeout 480      # slower interval, more slack
 *   node tools/alert-drill.mjs --monitor 804817973
 *   node tools/alert-drill.mjs --monitor "ChatBox ops alerts"
 *
 * What it changes: only the monitor's `url`, to the same endpoint with a wrong
 * token (a deterministic 401). Name, interval, contacts and keyword checks are
 * never sent back, and the original URL — which carries OPS_ALERT_TOKEN — is
 * kept in memory, written to a 0600 rescue file only until the drill ends and
 * never printed.
 *
 * It refuses to start when the endpoint is already alerting or the monitor is
 * not up: a drill during a real incident proves nothing and would also make the
 * recovery mail a lie.
 *
 * This sends real mail to the configured alert contacts. It is a drill, not a
 * test suite, and it is not for CI.
 *
 * Reads: secrets/uptimerobot.key (or UPTIMEROBOT_API_KEY)
 *        secrets/alert.token       (or OPS_ALERT_TOKEN)
 *
 * Exit: 0 drill passed · 1 drill failed · 2 refused to start
 *       3 the monitor could not be restored — fix this before anything else
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

const API = "https://api.uptimerobot.com/v2";
const APP = "https://chatbox.dpdns.org";
const ENDPOINT = APP + "/api/ops-alert";
const DEFAULT_MONITOR = "804817973";
const RESCUE = "/tmp/chatbox-alert-drill-restore.json";

/* Compared before and after the drill: everything the drill must not touch.
   `status` and `logs` are excluded because those are what it is exercising. */
const MUST_NOT_CHANGE = [
  "friendly_name",
  "type",
  "interval",
  "timeout",
  "alert_contacts",
  "http_method",
  "keyword_type",
  "keyword_value",
  "sub_type",
  "port",
  "url",
];

const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};

if (argv.includes("--help") || argv.includes("-h")) {
  console.log(readFileSync(new URL(import.meta.url), "utf8").split("*/")[0].replace(/^#!.*\n\/\*/, ""));
  process.exit(0);
}

const MONITOR_ARG = flag("--monitor", DEFAULT_MONITOR);
const PHASE_TIMEOUT_S = Number(flag("--timeout", "420"));
if (!Number.isFinite(PHASE_TIMEOUT_S) || PHASE_TIMEOUT_S < 120) {
  console.error("--timeout must be at least 120 seconds (one check interval plus slack).");
  process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const at = (seconds) => new Date(Number(seconds) * 1000).toISOString();
const clock = () => new Date().toISOString().slice(11, 19) + "Z";
const maskMail = (value) => String(value || "").replace(/^(.)(.*)(@.*)$/, "$1***$3");
const redactUrl = (url) => String(url || "").replace(/token=[^&\s]*/gi, "token=<redacted>");

function readSecret(file, variable) {
  const fromEnv = String(process.env[variable] || "").trim();
  if (fromEnv) return fromEnv;
  if (!existsSync(file)) {
    console.error(`missing ${file} (or ${variable} in the environment) — see secrets/README.md`);
    process.exit(2);
  }
  const value = readFileSync(file, "utf8").trim();
  if (!value) {
    console.error(`${file} is empty (or ${variable} in the environment)`);
    process.exit(2);
  }
  return value;
}

const apiKey = readSecret("secrets/uptimerobot.key", "UPTIMEROBOT_API_KEY");
const alertToken = readSecret("secrets/alert.token", "OPS_ALERT_TOKEN");

/* UptimeRobot v2 answers 200 with stat:"fail" for a rejected key, so the HTTP
   status alone would make an auth problem look like a working call. */
async function api(method, params) {
  const res = await fetch(`${API}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ api_key: apiKey, format: "json", ...params }).toString(),
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch (_) {
    throw new Error(`${method}: HTTP ${res.status}, body was not JSON`);
  }
  if (!body || body.stat !== "ok") {
    const reason = (body && body.error && body.error.message) || "refused";
    const code = body && body.error && body.error.code;
    throw new Error(`${method}: ${reason}${code ? ` (code ${code})` : ""}`);
  }
  return body;
}

async function monitor(id) {
  const body = await api("getMonitors", { monitors: id, logs: 1, alert_contacts: 1 });
  const found = (body.monitors || [])[0];
  if (!found) throw new Error(`monitor ${id} is not on this account`);
  return found;
}

/** Accepts an id, or a friendly name that matches exactly one monitor. */
async function resolveMonitor(value) {
  if (/^\d+$/.test(value)) return monitor(value);
  const body = await api("getMonitors", { logs: 1, alert_contacts: 1 });
  const matches = (body.monitors || []).filter((m) => m.friendly_name === value);
  if (matches.length !== 1) {
    throw new Error(
      matches.length
        ? `"${value}" matches ${matches.length} monitors; pass the id instead`
        : `no monitor named "${value}"`
    );
  }
  return monitor(matches[0].id);
}

async function endpoint(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { "Cache-Control": "no-cache" } });
  let body = null;
  try {
    body = await res.json();
  } catch (_) { /* a 401 from the app is JSON, but a proxy error need not be */ }
  return { status: res.status, body };
}

const newestLog = (m) => (m.logs || [])[0] || null;

async function waitFor(id, label, done, timeoutS) {
  const deadline = Date.now() + timeoutS * 1000;
  for (;;) {
    const m = await monitor(id);
    const log = newestLog(m);
    console.log(
      `  ${clock()}  ${String(m.status).padEnd(2)}` +
        `  newest log ${log ? log.type : "-"} ${log ? at(log.datetime) : ""}` +
        `  reason ${(log && log.reason && log.reason.code) || "-"}`
    );
    if (done(m)) return m;
    if (Date.now() > deadline) {
      throw new Error(`no ${label} within ${timeoutS}s (monitor still reports status ${m.status})`);
    }
    await sleep(15000);
  }
}

/* ── preconditions ───────────────────────────────────────────────────────
   A drill is only meaningful from a known-good start. */

console.log("ChatBox ops-alert drill\n");

const target = await resolveMonitor(MONITOR_ARG).catch((error) => {
  console.error(`cannot read the monitor: ${error.message}`);
  process.exit(2);
});
const id = target.id;
const before = target;
const originalUrl = before.url;

console.log(`monitor   ${before.friendly_name}  (id ${id}, ${before.interval}s interval, status ${before.status})`);
console.log(`watching  ${redactUrl(originalUrl)}`);
const contacts = (before.alert_contacts || []).map((c) => `${maskMail(c.value)} (threshold ${c.threshold})`);
console.log(`alerting  ${contacts.length ? contacts.join(", ") : "NO CONTACTS ATTACHED — a drill would page nobody"}`);

if (!contacts.length) {
  console.error("\nrefusing to drill: the monitor has no alert contact, so there is nothing to prove.");
  process.exit(2);
}
if (Number(before.status) !== 2) {
  console.error(`\nrefusing to drill: the monitor is not up (status ${before.status}). Fix or resume it first.`);
  process.exit(2);
}
if (!/[?&]token=/.test(originalUrl)) {
  console.error("\nrefusing to drill: the monitor URL does not carry a token parameter, so this is not the alert monitor.");
  process.exit(2);
}

const live = await endpoint(`${ENDPOINT}?token=${encodeURIComponent(alertToken)}`);
console.log(`endpoint  ${live.status} ${live.body ? live.body.state || "" : ""}`);
if (live.status !== 200 || !live.body || live.body.state !== "ok") {
  console.error(
    "\nrefusing to drill: the endpoint is not healthy right now, so a forced failure could not be told apart\n" +
      "from the real one. Resolve the incident first (curl it with the token, or open admin.html → Operations)."
  );
  process.exit(2);
}

/* The wrong-token URL is a deterministic 401 from the same handler: the same
   path, the same CDN rules, a status the monitor has already recorded for a
   real token mistake. */
const drillToken = "alert-drill-" + randomBytes(6).toString("hex");
const failingUrl = `${ENDPOINT}?token=${drillToken}`;
const probe = await endpoint(failingUrl);
console.log(`probe     ${probe.status} (expected 401 — a wrong token must not return 200)`);
if (probe.status === 200) {
  console.error("\nrefusing to drill: the wrong-token URL returned 200, so this would not force a failure.");
  process.exit(2);
}

/* ── the drill ───────────────────────────────────────────────────────────
   Restoring is the one thing that must happen on every path out of here —
   except a hard kill, which is what the rescue file is for. */

let restored = false;
let restoredUrl = null;

async function restore() {
  if (restored) return true;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await api("editMonitor", { id, url: originalUrl });
      const now = await monitor(id);
      if (now.url === originalUrl) {
        restored = true;
        restoredUrl = now.url;
        rmSync(RESCUE, { force: true });
        console.log(`  ${clock()}  restored the original URL (attempt ${attempt})`);
        return true;
      }
      console.log(`  ${clock()}  restore attempt ${attempt} did not take; retrying`);
    } catch (error) {
      console.log(`  ${clock()}  restore attempt ${attempt} failed: ${error.message}`);
    }
    await sleep(3000);
  }
  return false;
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, async () => {
    console.log(`\n${signal} — restoring the monitor before exiting`);
    const ok = await restore();
    if (!ok) {
      console.error(`could not restore. The monitor still points at the drill URL.`);
      console.error(`The original URL is in ${RESCUE} (0600).`);
    }
    process.exit(ok ? 130 : 3);
  });
}

/* If this process is killed outright, the token-bearing URL is only in memory,
   so it is staged here for exactly as long as the drill runs. */
writeFileSync(RESCUE, JSON.stringify({ monitorId: id, url: originalUrl, startedAt: new Date().toISOString() }), {
  mode: 0o600,
});
console.log(`rescue    ${RESCUE} (removed when the monitor is restored)`);

const drillStart = Math.floor(Date.now() / 1000);
let down = null;
let up = null;
let drillError = null;

try {
  console.log(`\n1/4 forcing a failure: ${redactUrl(failingUrl)}`);
  await api("editMonitor", { id, url: failingUrl });
  const changed = await monitor(id);
  if (changed.url === originalUrl) throw new Error("the monitor still has the original URL; the edit did not take");
  console.log("  waiting for the monitor to observe it (its own interval, not ours)");

  down = await waitFor(id, "down transition", (m) => {
    const log = newestLog(m);
    return Number(m.status) === 8 || Number(m.status) === 9 || (log && Number(log.type) === 1 && Number(log.datetime) >= drillStart);
  }, PHASE_TIMEOUT_S);
  const downLog = newestLog(down);
  console.log(`  DOWN  ${at(downLog.datetime)}  status ${down.status}  reason ${(downLog.reason && downLog.reason.code) || "-"}`);
} catch (error) {
  /* Held, not thrown: the finally below has to put the monitor back before
     anything is reported, and a stack trace would bury the restore line. */
  drillError = error;
} finally {
  /* Restore before waiting for recovery, so the outage is one check wide even
     if the down wait timed out. */
  console.log("\n2/4 restoring the original URL");
  const ok = await restore();
  if (!ok) {
    console.error(`\nRESTORE FAILED — the monitor is still pointed at the drill URL.`);
    console.error(`The original URL is in ${RESCUE} (0600). Restore it from the UptimeRobot dashboard.`);
    process.exit(3);
  }
}

if (drillError || !down) {
  console.error(`\nno down transition: ${drillError ? drillError.message : "nothing to compare against"}`);
  console.error("The monitor URL is restored. The alert produced no down event, so the pager is not proven.");
  process.exit(1);
}

console.log("\n3/4 waiting for the recovery transition");
try {
  up = await waitFor(id, "recovery transition", (m) => {
    const log = newestLog(m);
    return Number(m.status) === 2 && log && Number(log.type) === 2 && Number(log.datetime) > Number(newestLog(down).datetime);
  }, PHASE_TIMEOUT_S);
  const upLog = newestLog(up);
  console.log(`  UP    ${at(upLog.datetime)}  status ${up.status}  reason ${(upLog.reason && upLog.reason.code) || "-"}`);
} catch (error) {
  console.error(`\nno recovery: ${error.message}`);
  console.error("The URL is restored, but UptimeRobot has not reported the monitor up yet. Check it in the dashboard.");
  process.exit(1);
}

console.log("\n4/4 verifying the monitor is exactly as it was");
const after = await monitor(id);
const drift = MUST_NOT_CHANGE.filter((field) => JSON.stringify(before[field]) !== JSON.stringify(after[field]));
if (after.url !== originalUrl) drift.push("url (differs from the saved original)");

const downLog = newestLog(down);
const upLog = newestLog(up);
const duration = Number(downLog.duration) || Number(upLog.datetime) - Number(downLog.datetime);

console.log(`\n${before.friendly_name} (id ${id})`);
console.log(`  down      ${at(downLog.datetime)}  reason ${(downLog.reason && downLog.reason.code) || "-"}  status ${down.status}`);
console.log(`  up        ${at(upLog.datetime)}  reason ${(upLog.reason && upLog.reason.code) || "-"}  status ${after.status}`);
console.log(`  outage    ${duration}s, one interval wide`);
console.log(`  alerted   ${contacts.join(", ")} — UptimeRobot mails on each transition above`);
console.log(`  restored  ${redactUrl(after.url)}`);
console.log(`  config    ${drift.length ? "CHANGED: " + drift.join(", ") : "unchanged (" + MUST_NOT_CHANGE.length + " fields compared)"}`);

if (drift.length) {
  console.log("\nDRILL FAILED: the monitor was restored to a different configuration than it started with.");
  process.exit(1);
}

console.log(
  "\nDrill passed: a non-200 was turned into a down event and the recovery was turned into an up event.\n" +
    "This proves the monitor, the transition and the alert contact. It cannot prove the mail reached the\n" +
    "inbox — UptimeRobot exposes no delivery record, so check the mailbox for the two messages."
);
process.exit(0);
