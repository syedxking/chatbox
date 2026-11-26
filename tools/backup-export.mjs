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
 */
import { mkdirSync, writeFileSync, readdirSync, rmSync, statSync } from "node:fs";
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
const KEEP = Number.parseInt(flag("--keep", "14"), 10);
const PAGE = 1000;

const R2 = {
  account: process.env.R2_ACCOUNT_ID || "",
  key: process.env.R2_ACCESS_KEY_ID || "",
  secret: process.env.R2_SECRET_ACCESS_KEY || "",
  bucket: process.env.R2_BUCKET || "",
};
const R2_READY = Object.values(R2).every(Boolean);

/* A view is readable through PostgREST but is not a COPY target, and its rows
   are the table's rows anyway. */
const NOT_TABLES = new Set(["public_profiles"]);

/* Offset paging needs an ORDER BY, and that needs a unique-ish column. */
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

/* Paging by offset with no ORDER BY can repeat or skip rows, and a backup that
   is silently short is worse than one that fails. The first page doubles as the
   probe: whichever candidate column appears in a returned row is used to sort,
   and a table too large to fit one page without any of them is an error rather
   than a guess. */
async function tableRows(table) {
  const first = await fetch(`${URL_BASE}/rest/v1/${table}?select=*&limit=${PAGE}`, { headers });
  if (!first.ok) throw new Error(`${table} ${first.status} ${(await first.text()).slice(0, 100)}`);
  let rows = await first.json();
  if (!Array.isArray(rows)) throw new Error(`${table}: unexpected response`);

  const sample = rows[0];
  const order = sample ? ORDER_CANDIDATES.find((c) => c in sample) : undefined;

  if (rows.length === PAGE) {
    if (!order) throw new Error(`${table}: ${PAGE}+ rows and no sortable column (${ORDER_CANDIDATES.join(", ")}) — refusing to page without ORDER BY`);
    rows = [];
    for (let offset = 0; ; offset += PAGE) {
      const res = await fetch(`${URL_BASE}/rest/v1/${table}?select=*&order=${order}.asc&limit=${PAGE}&offset=${offset}`, { headers });
      if (!res.ok) throw new Error(`${table} ${res.status} ${(await res.text()).slice(0, 100)}`);
      const page = await res.json();
      rows.push(...page);
      if (page.length < PAGE) break;
    }
  }
  return rows;
}

/* PostgREST returns the same key set for every row of a table, so the first row
   defines the columns. */
function toCsv(rows) {
  if (!rows.length) return "";
  const columns = Object.keys(rows[0]);
  const lines = [columns.join(",")];
  for (const row of rows) lines.push(columns.map((c) => csvCell(row[c])).join(","));
  return lines.join("\n") + "\n";
}

/* UNTESTED. Cloudflare refuses every R2 call for this account with "Please
   enable R2 through the Cloudflare Dashboard", so this branch has never run
   end to end. It is kept because the export it uploads is verified, but treat
   an R2 copy as unproven until BACKUPS.md says otherwise. */
function uploadToR2(manifestPath, files, stamp) {
  /* The manifest goes up too: a bucket of CSVs without it cannot be restored,
     because nothing would say which table each file belongs to. */
  for (const { file, path } of [...files, { file: "meta.json", path: manifestPath }]) {
    try {
      execFileSync("curl", [
        "-fsS",
        "--aws-sigv4", "aws:amz:auto:s3",
        "--user", `${R2.key}:${R2.secret}`,
        "-X", "PUT",
        "--upload-file", path,
        `https://${R2.account}.r2.cloudflarestorage.com/${R2.bucket}/chatbox/${stamp}/${file}`,
      ], { stdio: ["ignore", "ignore", "pipe"] });
      console.log(`  uploaded ${file}`);
    } catch (error) {
      const detail = String((error.stderr || "").toString() || error.message).split("\n")[0];
      console.log(`  FAILED upload ${file}: ${detail}`);
      return false;
    }
  }
  return true;
}

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const outDir = join(OUT_ROOT, stamp);
mkdirSync(outDir, { recursive: true });

console.log(`Backup → ${outDir}`);
const manifest = { takenAt: new Date().toISOString(), source: URL_BASE.replace(/^https?:\/\//, ""), tables: [] };
const files = [];
let failures = 0;

for (const table of await tableNames()) {
  try {
    const rows = await tableRows(table);
    const text = toCsv(rows);
    const file = `${table}.csv`;
    const path = join(outDir, file);
    writeFileSync(path, text);
    files.push({ file, path });
    manifest.tables.push({ name: table, file, rows: rows.length, bytes: Buffer.byteLength(text) });
    console.log(`  ${table.padEnd(20)} ${String(rows.length).padStart(6)} rows  ${(Buffer.byteLength(text) / 1024).toFixed(1)} KiB`);
  } catch (error) {
    failures++;
    console.log(`  ${table.padEnd(20)} FAILED — ${String((error && error.message) || error).slice(0, 120)}`);
  }
}

manifest.ok = failures === 0;
const manifestPath = join(outDir, "meta.json");
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");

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
  console.log(uploadToR2(manifestPath, files, stamp) ? "R2 upload complete." : "R2 upload incomplete — the local copy is still on disk.");
} else {
  console.log("R2 not configured (R2_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY / R2_BUCKET) — keeping the local copy only.");
}

console.log(failures ? `${failures} table(s) failed.` : `Done — ${manifest.tables.length} tables, ${manifest.tables.reduce((n, t) => n + t.rows, 0)} rows.`);
process.exit(failures ? 1 : 0);
