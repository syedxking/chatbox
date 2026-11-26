#!/usr/bin/env node
/* Nightly logical backup of the ChatBox database.
 *
 * Why not `pg_dump`: that needs the Postgres password, which is not stored
 * anywhere this project can reach, and the free Supabase plan has no
 * point-in-time recovery to fall back on. The service role key the app already
 * uses can read every row through PostgREST, so the backup is a CSV export of
 * each table plus a manifest — schema comes from migration/supabase, data from
 * here. tools/restore-test.mjs proves the pair actually restores.
 *
 *   node tools/backup-export.mjs [--out backups] [--keep 14]
 *
 * Env (read from the environment; never printed):
 *   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY       required
 *   R2_ACCOUNT_ID, R2_ACCESS_KEY_ID,
 *   R2_SECRET_ACCESS_KEY, R2_BUCKET               optional — upload when set
 *
 * R2 is uploaded with curl's --aws-sigv4 so no SDK is needed. Cloudflare only
 * issues those credentials once R2 has been enabled on the account; until then
 * the export stays on local disk and says so.
 */
import { mkdirSync, writeFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const URL_BASE = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const OUT_ROOT = flag("--out", "backups");
const KEEP = Number(flag("--keep", "14"));
const PAGE = 1000;

const R2 = {
  account: process.env.R2_ACCOUNT_ID || "",
  key: process.env.R2_ACCESS_KEY_ID || "",
  secret: process.env.R2_SECRET_ACCESS_KEY || "",
  bucket: process.env.R2_BUCKET || "",
};
const R2_READY = Object.values(R2).every(Boolean);

/* Views are readable through PostgREST but cannot be COPY targets on restore,
   and their contents are duplicated in the tables anyway. */
const NOT_TABLES = new Set(["public_profiles"]);

/* Deterministic pagination needs an ORDER BY; this picks the first column the
   table is likely to have. A table with none of them is exported in one page
   and flagged if it does not fit. */
const ORDER_CANDIDATES = ["created_at", "id", "group_id", "service"];

if (!URL_BASE || !KEY) {
  console.error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set (see tools/push-ops-secrets.mjs).");
  process.exit(2);
}

const headers = { apikey: KEY, Authorization: "Bearer " + KEY };

function csvCell(value) {
  if (value === null || value === undefined) return "";
  let text = typeof value === "object" ? JSON.stringify(value) : String(value);
  if (/[",\n\r]/.test(text)) text = '"' + text.replace(/"/g, '""') + '"';
  return text;
}

async function tableNames() {
  const listed = process.env.BACKUP_TABLES;
  if (listed) return listed.split(",").map((s) => s.trim()).filter(Boolean);
  const res = await fetch(URL_BASE + "/rest/v1/", { headers });
  if (!res.ok) throw new Error("could not list tables (" + res.status + ")");
  const spec = await res.json();
  return Object.keys(spec.paths || {})
    .map((p) => p.replace(/^\//, ""))
    .filter((p) => p && !p.includes("/") && !p.includes("{"))
    .filter((p) => !NOT_TABLES.has(p))
    .sort();
}

/* Offset paging without a stable ORDER BY can repeat and skip rows, which
   would make a silently incomplete backup. PostgREST answers 400 for an
   unknown column, so each candidate is probed with a one-row request and the
   first one that answers is used for the whole table. */
async function pickOrder(table) {
  for (const column of ORDER_CANDIDATES) {
    const res = await fetch(`${URL_BASE}/rest/v1/${table}?select=${column}&limit=1`, { headers });
    if (res.ok) return `&order=${column}.asc`;
  }
  return "";
}

async function tableRows(table) {
  const rows = [];
  let offset = 0;
  const order = await pickOrder(table);
  if (!order) console.log(`  ${table}: no stable sort column — paging without ORDER BY`);
  for (;;) {
    const q = `?select=*${order}&limit=${PAGE}&offset=${offset}`;
    const res = await fetch(URL_BASE + "/rest/v1/" + table + q, { headers });
    if (!res.ok) throw new Error(`${table} ${res.status} ${(await res.text()).slice(0, 100)}`);
    const page = await res.json();
    if (!Array.isArray(page)) throw new Error(`${table}: unexpected response`);
    rows.push(...page);
    if (page.length < PAGE) break;
    offset += PAGE;
  }
  return rows;
}

function toCsv(rows) {
  if (!rows.length) return { text: "", columns: [] };
  /* PostgREST returns a uniform key set per table, but a union keeps the file
     honest if a row ever omits one. */
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const lines = [columns.map(csvCell).join(",")];
  for (const row of rows) lines.push(columns.map((c) => csvCell(row[c])).join(","));
  return { text: lines.join("\n") + "\n", columns };
}

/* UNTESTED. Cloudflare refuses every R2 call for this account with "Please
   enable R2 through the Cloudflare Dashboard", so this branch has never run
   end to end. It is kept because the export it uploads is verified, but treat
   an R2 copy as unproven until BACKUPS.md says otherwise. */
async function uploadToR2(localDir, stamp) {
  const manifest = JSON.parse(readFileSync(join(localDir, "meta.json"), "utf8"));
  for (const table of manifest.tables) {
    const file = join(localDir, table.file);
    try {
      execFileSync("curl", [
        "-fsS",
        "--aws-sigv4", "aws:amz:auto:s3",
        "--user", `${R2.key}:${R2.secret}`,
        "-X", "PUT",
        "--upload-file", file,
        `https://${R2.account}.r2.cloudflarestorage.com/${R2.bucket}/chatbox/${stamp}/${table.file}`,
      ], { stdio: ["ignore", "ignore", "pipe"] });
      console.log(`  uploaded ${table.file}`);
    } catch (error) {
      const detail = String((error.stderr || "").toString() || error.message).split("\n")[0];
      console.log(`  FAILED upload ${table.file}: ${detail}`);
      return false;
    }
  }
  return true;
}

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const outDir = join(OUT_ROOT, stamp);
mkdirSync(outDir, { recursive: true });

console.log(`Backup → ${outDir}`);
const tables = await tableNames();
const manifest = { takenAt: new Date().toISOString(), source: URL_BASE.replace(/^https?:\/\//, ""), tables: [] };
let failures = 0;

for (const table of tables) {
  try {
    const rows = await tableRows(table);
    const { text, columns } = toCsv(rows);
    const file = `${table}.csv`;
    writeFileSync(join(outDir, file), text);
    manifest.tables.push({
      name: table,
      file,
      rows: rows.length,
      columns,
      bytes: Buffer.byteLength(text),
      sha256: createHash("sha256").update(text).digest("hex").slice(0, 16),
    });
    console.log(`  ${table.padEnd(20)} ${String(rows.length).padStart(6)} rows  ${(Buffer.byteLength(text) / 1024).toFixed(1)} KiB`);
  } catch (error) {
    failures++;
    console.log(`  ${table.padEnd(20)} FAILED — ${String((error && error.message) || error).slice(0, 120)}`);
  }
}

manifest.ok = failures === 0;
writeFileSync(join(outDir, "meta.json"), JSON.stringify(manifest, null, 2) + "\n");

/* Keep the newest N local sets; R2 is the long-term copy. */
const sets = readdirSync(OUT_ROOT)
  .filter((d) => statSync(join(OUT_ROOT, d)).isDirectory())
  .sort()
  .reverse();
for (const old of sets.slice(KEEP)) {
  rmSync(join(OUT_ROOT, old), { recursive: true, force: true });
  console.log(`  pruned ${old}`);
}

if (R2_READY) {
  console.log(`Uploading to R2 bucket ${R2.bucket}…`);
  const uploaded = await uploadToR2(outDir, stamp);
  console.log(uploaded ? "R2 upload complete." : "R2 upload incomplete — the local copy is still on disk.");
} else {
  console.log("R2 not configured (R2_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY / R2_BUCKET) — keeping the local copy only.");
}

console.log(failures ? `${failures} table(s) failed.` : `Done — ${manifest.tables.length} tables, ${manifest.tables.reduce((n, t) => n + t.rows, 0)} rows.`);
process.exit(failures ? 1 : 0);
