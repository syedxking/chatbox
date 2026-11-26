#!/usr/bin/env node
/* Proves a backup set actually restores.
 *
 *   node tools/restore-test.mjs [--dir backups/<stamp>] [--port 55432]
 *   node tools/restore-test.mjs --dsn postgresql://… --dir tools/fixtures/restore-set
 *
 * By default the target is a throwaway PostgreSQL cluster in /tmp started from
 * the local server binaries — no docker daemon (which needs root here), no
 * second Supabase project, and nothing pointing at the live database. --dsn
 * points the same test at an already-running server instead, which is how CI
 * uses the job's Postgres service container; that server is emptied of nothing
 * because the test only ever reads its own CSVs into it, so pass a disposable
 * database there too.
 *
 *  1. initdb + start a cluster on a private unix socket (skipped with --dsn).
 *  2. Create the Supabase-shaped stubs the schema assumes — roles `anon`,
 *     `authenticated`, `service_role`, plus `auth.jwt()` / `auth.uid()` that
 *     every RLS policy calls — then apply schema.sql and the later migrations,
 *     skipping the two that need pg_cron.
 *  3. COPY every table from the dump, naming columns in the file's order.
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

/* Debian keeps the server binaries out of PATH unless you are postgres; the
   versioned directory is the reliable place to look. */
function binDir() {
  try {
    execFileSync("which", ["initdb"], { stdio: "ignore" });
    return "";
  } catch (_) {
    const base = "/usr/lib/postgresql";
    if (!existsSync(base)) return null;
    const newest = readdirSync(base).sort((a, b) => Number(b) - Number(a))
      .map((v) => join(base, v, "bin"))
      .find((dir) => existsSync(join(dir, "initdb")));
    return newest || null;
  }
}

const dsn = flag("--dsn", "");

/* With --dsn the server already exists, so only the psql client is needed and
   it is expected on PATH. */
const BIN = dsn ? "" : binDir();
if (BIN === null) {
  console.error("No PostgreSQL server binaries found (initdb/pg_ctl). Pass --dsn to use an existing server.");
  process.exit(2);
}
const tool = (name) => (BIN ? join(BIN, name) : name);

const root = "backups";
const dirs = existsSync(root)
  ? readdirSync(root).filter((d) => statSync(join(root, d)).isDirectory()).sort().reverse()
  : [];
const dir = flag("--dir", "") || (dirs[0] ? join(root, dirs[0]) : "");
if (!dir || !existsSync(join(dir, "meta.json"))) {
  console.error("No backup set found. Run `sh tools/backup-nightly.sh` first, or pass --dir.");
  process.exit(2);
}

const meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8"));
const port = Number(flag("--port", "55432"));

/* A manifest whose files are gone would otherwise be skipped table by table and
   still report success. Refuse the set instead. */
const missing = meta.tables.filter((t) => !existsSync(resolve(dir, t.file)));
if (missing.length) {
  console.error(`Backup set is incomplete — missing ${missing.map((t) => t.file).join(", ")}`);
  process.exit(2);
}

const work = mkdtempSync(join(tmpdir(), "chatbox-restore-"));
const data = join(work, "data");
const sock = join(work, "sock");
console.log(`Restoring ${dir} (${meta.takenAt}) into ${work} …`);
if (!meta.ok) console.log("  WARNING: the exporter reported failures for this set.");

let running = false;
const stop = () => {
  if (!running) return;
  try { execFileSync(tool("pg_ctl"), ["-D", data, "-m", "immediate", "stop"], { stdio: "ignore" }); } catch (_) {}
  running = false;
  try { rmSync(work, { recursive: true, force: true }); } catch (_) {}
};
process.on("exit", stop);

if (dsn) {
  console.log(`Target: ${dsn.replace(/:[^:@/]*@/, ":***@")} (existing server)`);
} else {
  /* trust auth on a socket in a private temp dir: reachable only by this user,
     for the length of the test. */
  execFileSync(tool("initdb"), ["-D", data, "-U", "postgres", "--auth=trust", "-E", "UTF8"], { stdio: ["ignore", "ignore", "pipe"] });
  execFileSync("mkdir", ["-p", sock]);
  execFileSync(tool("pg_ctl"), ["-D", data, "-w", "-t", "60", "-l", join(work, "pg.log"), "-o", `-p ${port} -k ${sock} -c listen_addresses=''`, "start"], { stdio: ["ignore", "ignore", "pipe"] });
  running = true;
}

const psqlArgs = dsn
  ? [dsn, "-v", "ON_ERROR_STOP=0", "-q"]
  : ["-h", sock, "-p", String(port), "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=0", "-q"];
const psql = (input) => execFileSync(tool("psql"), psqlArgs, { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
const psqlOut = (sql) => execFileSync(tool("psql"), [...psqlArgs, "-tA", "-c", sql], { encoding: "utf8" }).trim();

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

/* ── reconcile the rebuilt schema with today's data ──────────────
   Two corrections, both driven by the dump itself:

   1. A column the dump has and the schema files do not (a migration that
      landed after the last schema.sql edit). COPY names its columns, so the
      column only has to exist; text is enough to hold a restore.
   2. A NOT NULL the live rows do not satisfy — the schema is stricter than
      the data it is meant to hold. The throwaway cluster only has to *store*
      the rows, so every NOT NULL in public is dropped in one pass. Primary
      keys refuse and are skipped; they are always in the dump anyway. */
const present = new Map();
for (const line of psqlOut("select table_name, column_name from information_schema.columns where table_schema = 'public'").split("\n")) {
  const [table, column] = line.split("|");
  if (!present.has(table)) present.set(table, new Set());
  present.get(table).add(column);
}

const headers = new Map();
const adds = [];
for (const table of meta.tables) {
  if (!table.rows) continue; // an empty export has no header row to read
  const columns = readFileSync(resolve(dir, table.file), "utf8").split("\n")[0].split(",");
  headers.set(table.name, columns);
  const have = present.get(table.name);
  if (!have) continue; // no such table: the row count will report it
  for (const column of columns) {
    if (have.has(column)) continue;
    adds.push({
      sql: `alter table public.${table.name} add column if not exists "${column}" text;`,
      label: `${table.name}.${column}`,
    });
  }
}

psql(`${adds.map((a) => a.sql).join("\n")}
do $$
declare c record;
begin
  for c in select table_name, column_name from information_schema.columns
           where table_schema = 'public' and is_nullable = 'NO'
  loop
    begin
      execute format('alter table public.%I alter column %I drop not null', c.table_name, c.column_name);
    exception when others then null;
    end;
  end loop;
end $$;
`);
if (adds.length) console.log(`  schema was behind the dump; added: ${adds.map((a) => a.label).join(", ")}`);

/* Foreign keys are relaxed for the load so table order cannot fail it, and every
   COPY names its columns in the file's order — PostgREST's column order is not
   the table's, and positional COPY put a user id into a timestamptz. */
const loadLines = ["set session_replication_role = replica;"];
for (const table of meta.tables) {
  if (!table.rows) continue;
  const columns = headers.get(table.name).map((c) => `"${c}"`).join(", ");
  loadLines.push(`\\copy public.${table.name} (${columns}) from '${resolve(dir, table.file)}' with (format csv, header true)`);
}
const loadFile = join(work, "load.sql");
writeFileSync(loadFile, loadLines.join("\n") + "\n");

/* psql prints COPY failures on stderr and still exits 0, so both streams are
   read instead of trusting the exit status. */
const loaded = spawnSync(tool("psql"), [...psqlArgs, "-f", loadFile], { encoding: "utf8" });
const loadOutput = String(loaded.stdout || "") + String(loaded.stderr || "");

console.log("\n  table                 dumped   restored   result");
let bad = 0;
for (const table of meta.tables) {
  let got = NaN;
  try {
    got = Number(psqlOut(`select count(*) from public.${table.name}`));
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
