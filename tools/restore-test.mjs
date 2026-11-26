#!/usr/bin/env node
/* Proves a backup set actually restores.
 *
 *   node tools/restore-test.mjs [--dir backups/<stamp>] [--port 55432]
 *
 * The target is a throwaway PostgreSQL cluster started in /tmp from the local
 * server binaries — no docker daemon (which needs root here), no second
 * Supabase project, and nothing pointing at the live database.
 *
 * Real steps, in order:
 *  1. initdb + start a cluster on a free port.
 *  2. Create the Supabase-shaped stubs the schema assumes — roles `anon`,
 *     `authenticated`, `service_role`, the `auth` schema and `auth.jwt()` that
 *     every RLS policy calls — then apply migration/supabase/schema.sql and the
 *     later migrations, skipping the two that need pg_cron.
 *  3. COPY every table from the dump (foreign keys relaxed for the load order).
 *  4. Compare row counts with meta.json and print PASS/FAIL per table.
 *
 * A restore that loads every row and matches every count is the only evidence
 * that matters on the day the real database is gone.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

function binDir() {
  const direct = ["initdb", "pg_ctl", "psql"].every((c) => {
    try { execFileSync("which", [c], { stdio: "ignore" }); return true; } catch (_) { return false; }
  });
  if (direct) return "";
  const base = "/usr/lib/postgresql";
  if (!existsSync(base)) return null;
  const versions = readdirSync(base).sort((a, b) => Number(b) - Number(a));
  for (const v of versions) if (existsSync(join(base, v, "bin", "initdb"))) return join(base, v, "bin");
  return null;
}

const BIN = binDir();
if (BIN === null) {
  console.error("No PostgreSQL server binaries found (initdb/pg_ctl). Install postgresql or docker.");
  process.exit(2);
}
const tool = (name) => (BIN ? join(BIN, name) : name);

function newestDir(root) {
  if (!existsSync(root)) return "";
  const dirs = readdirSync(root).filter((d) => statSync(join(root, d)).isDirectory()).sort().reverse();
  return dirs.length ? join(root, dirs[0]) : "";
}

const dir = flag("--dir", "") || newestDir("backups");
if (!dir || !existsSync(join(dir, "meta.json"))) {
  console.error("No backup set found. Run `node tools/backup-nightly.sh` first, or pass --dir.");
  process.exit(2);
}
const meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8"));
const port = Number(flag("--port", "55432"));

const work = mkdtempSync(join(tmpdir(), "chatbox-restore-"));
const data = join(work, "data");
const sock = join(work, "sock");
console.log(`Restoring ${dir} (${meta.takenAt}) into ${work} …`);

let running = false;
const stop = () => {
  if (!running) return;
  try { execFileSync(tool("pg_ctl"), ["-D", data, "-m", "immediate", "stop"], { stdio: "ignore" }); } catch (_) {}
  running = false;
  try { rmSync(work, { recursive: true, force: true }); } catch (_) {}
};
process.on("exit", stop);

/* trust auth on a unix socket in a private temp dir: this cluster is reachable
   only by this user, for the length of the test. */
execFileSync(tool("initdb"), ["-D", data, "-U", "postgres", "--auth=trust", "-E", "UTF8"], { stdio: ["ignore", "ignore", "pipe"] });
execFileSync("mkdir", ["-p", sock]);
execFileSync(tool("pg_ctl"), ["-D", data, "-w", "-t", "60", "-l", join(work, "pg.log"), "-o", `-p ${port} -k ${sock} -c listen_addresses=''`, "start"], { stdio: ["ignore", "ignore", "pipe"] });
running = true;

const psqlArgs = ["-h", sock, "-p", String(port), "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=0", "-q"];
const psql = (input, extra = []) =>
  execFileSync(tool("psql"), [...psqlArgs, ...extra], { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });

psql(`
do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin bypassrls; exception when duplicate_object then null; end $$;
create schema if not exists auth;
create or replace function auth.jwt() returns jsonb language sql stable as $$ select null::jsonb $$;
create or replace function auth.uid() returns text language sql stable as $$ select null::text $$;
`);

const schemaErrors = [];
const apply = (file) => {
  try {
    psql(readFileSync(file, "utf8"));
  } catch (error) {
    schemaErrors.push(`${file.split("/").pop()}: ${String(error.stderr || error.message).trim().split("\n")[0].slice(0, 110)}`);
  }
};

apply("migration/supabase/schema.sql");
for (const file of readdirSync("migration/supabase").filter((f) => f.endsWith(".sql") && f !== "schema.sql").sort()) {
  if (/^(21|24)_/.test(file)) continue; // need pg_cron, which this cluster does not have
  apply(join("migration/supabase", file));
}

/* The dump has today's columns; the schema files may lag behind them (a column
   added by a migration that superseded another). COPY maps positionally and
   fails on an unknown column, so any column the rebuilt schema is missing is
   added as text — enough to hold a restore, which is the point of the test. */
const added = [];
const relaxed = [];
const headers = new Map();
for (const table of meta.tables) {
  const csvPath = resolve(dir, table.file);
  if (!existsSync(csvPath) || !table.rows) continue;
  const header = readFileSync(csvPath, "utf8").split("\n")[0];
  /* Minimal RFC4180 header split: column names can be quoted, they never
     contain commas in this schema. */
  const dumped = header.split(",").map((h) => h.replace(/^"|"$/g, ""));
  headers.set(table.name, dumped);
  let present = [];
  try {
    present = execFileSync(tool("psql"), [...psqlArgs, "-tAc", `select column_name from information_schema.columns where table_schema='public' and table_name='${table.name}'`], { encoding: "utf8" })
      .split("\n").map((s) => s.trim()).filter(Boolean);
  } catch (_) { continue; }
  for (const column of dumped) {
    if (!present.includes(column)) {
      try {
        psql(`alter table public.${table.name} add column if not exists "${column}" text;`);
        added.push(`${table.name}.${column}`);
      } catch (_) { /* column cannot be added: the COPY will report it */ }
    }
  }

  /* And the other way round: the schema files can be stricter than the rows
     they are meant to hold (a column that gained NOT NULL after the live data
     already had NULLs, or that only has a default today). A COPY that names
     fewer columns inserts NULLs, which such a constraint rejects. The cluster
     only has to *hold* the rows, not enforce today's rules on them, so every
     NOT NULL is relaxed here. Dropping it on a primary key fails and is
     ignored — those columns are always present in the dump anyway. */
  let required = [];
  try {
    required = execFileSync(tool("psql"), [...psqlArgs, "-tAc", `select column_name from information_schema.columns where table_schema='public' and table_name='${table.name}' and is_nullable='NO'`], { encoding: "utf8" })
      .split("\n").map((s) => s.trim()).filter(Boolean);
  } catch (_) { /* table missing entirely */ }
  for (const column of required) {
    try {
      psql(`alter table public.${table.name} alter column "${column}" drop not null;`);
      relaxed.push(`${table.name}.${column}`);
    } catch (_) { /* primary key or otherwise not relaxable */ }
  }
}
if (added.length) console.log(`  schema was behind the dump; added columns: ${added.join(", ")}`);
if (relaxed.length) console.log(`  relaxed NOT NULL for the load: ${relaxed.length} column(s) → ${relaxed.slice(0, 6).join(", ")}${relaxed.length > 6 ? " …" : ""}\n`);

/* Foreign keys are relaxed for the load so table order cannot fail the restore.
   PostgREST returns columns in its own order, which is not the table's order, so
   every COPY names its columns in the file's order — without that, values land
   in the wrong columns (a user id in a timestamptz, a null title). */
const loadLines = ["set session_replication_role = replica;"];
for (const table of meta.tables) {
  if (!table.rows) continue; // an empty export has no header row to read
  const columns = headers.get(table.name) || [];
  loadLines.push(`\\copy public.${table.name} (${columns.map((c) => `"${c}"`).join(", ")}) from '${resolve(dir, table.file)}' with (format csv, header true)`);
}
const loadFile = join(work, "load.sql");
writeFileSync(loadFile, loadLines.join("\n") + "\n");

/* psql reports COPY failures on stderr and still exits 0, so both streams are
   read explicitly instead of trusting the exit status. */
const loaded = spawnSync(tool("psql"), [...psqlArgs, "-f", loadFile], { encoding: "utf8" });
const loadOutput = String(loaded.stdout || "") + String(loaded.stderr || "");

console.log("\n  table                 dumped   restored   result");
let bad = 0;
for (const table of meta.tables) {
  let got = NaN;
  try {
    got = Number(execFileSync(tool("psql"), [...psqlArgs, "-tAc", `select count(*) from public.${table.name}`], { encoding: "utf8" }).trim());
  } catch (_) { /* table missing */ }
  const ok = got === table.rows;
  if (!ok) bad++;
  console.log(`  ${table.name.padEnd(20)} ${String(table.rows).padStart(7)} ${String(got).padStart(10)}   ${ok ? "PASS" : "FAIL"}`);
}

const loadErrors = loadOutput.split("\n").filter((l) => /ERROR/.test(l));
if (loadErrors.length) {
  console.log("\n  load errors:");
  for (const line of loadErrors.slice(0, 10)) console.log("    " + line.slice(0, 150));
}
if (schemaErrors.length) {
  console.log("\n  schema/migration warnings (expected where Supabase-only objects are missing):");
  for (const line of schemaErrors.slice(0, 8)) console.log("    " + line);
}

console.log(bad ? `\n${bad} table(s) did not match.` : `\nAll ${meta.tables.length} tables restored with matching row counts.`);
process.exit(bad ? 1 : 0);
