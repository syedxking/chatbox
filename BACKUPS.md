# Backups — what works, what does not

Verified 2026-11-26 against `backups/2026-11-26T12-41-43-222Z`.

| Piece | Status |
|---|---|
| Export — `tools/backup-export.mjs` | **Working.** Verified run: 17 tables, 95 rows, CSV + `meta.json` per table. |
| Restore test — `tools/restore-test.mjs` | **Working.** Verified: all 17 tables restored into a throwaway PostgreSQL 18 cluster with matching row counts. |
| Nightly schedule | **Installed** 2026-11-26: user crontab runs the exporter daily at 03:15. Only fires while this machine is on; see the caveat below. |
| Upload to Cloudflare R2 | **Untested.** R2 is not enabled on the account (`code 10042 — Please enable R2`), so the upload branch has never executed. Do not count on an R2 copy existing. |
| `secrets/backup.env` | **Removed.** `vercel env pull` writes `[SENSITIVE]` placeholders for the 10 secret values, so that file was misleading. The runner reads `migration/.env.local` instead. |

## What a backup actually is

A logical export through PostgREST using the service-role key: one CSV per table plus a
manifest (row count and byte size per table, and whether the run had failures).

It is **not** `pg_dump`. The Postgres password is not stored anywhere this project can
read, and free-plan Supabase has no point-in-time recovery — this is the backup that
exists instead of one.

What the dump does **not** contain:

- **No schema.** Schema lives in `migration/supabase/` (`schema.sql` + numbered
  migrations). A restore is: apply those to an empty database, then load the CSVs.
- **No views or other schemas.** `public_profiles` is a view and is skipped; `auth` and
  `storage` belong to Supabase and are not exported.
- **No sequences.** Ids in this schema are `uuid`/`text`, so there is nothing to reset.

## Commands

```bash
sh tools/backup-nightly.sh          # export now (keeps the newest 14 local sets)
node tools/restore-test.mjs         # prove the newest set restores, row for row
node tools/restore-test.mjs --dir backups/<stamp>   # prove a specific set
```

The restore test starts its own cluster in a temp directory, applies the schema and
migrations, loads every CSV, and prints PASS/FAIL per table. Exit code is non-zero if
any table does not match — that is the signal to distrust the backup.

## The nightly run

Installed in the user crontab (`crontab -l`), and verified to run under cron's minimal
environment (`env -i PATH=/usr/bin:/bin`): exit 0, 17 tables. The runner loads its own
credentials, so nothing secret appears in the crontab line:

```
15 3 * * * /home/omes/Downloads/chatbox/tools/backup-nightly.sh >> /home/omes/Downloads/chatbox/backups/nightly.log 2>&1
```

Caveats worth knowing:

- This is a **desktop**, not a server. Cron only fires if the machine is powered on at
  03:15; a laptop that is asleep skips the night silently. `backups/nightly.log` is the
  only record of what ran.
- The job keeps the newest 14 local sets. With R2 unconfigured that means 14 days of
  history on one disk — a disk failure takes the database and its backups together.

`backups/` contains real user data and is git-ignored.

## To finish the R2 leg

1. Cloudflare dashboard → **R2** → enable it (the free tier is enough; billing setup is
   required even for the free allowance).
2. **R2 → Manage API Tokens** → create a token with *Object Read & Write*, scoped to one
   bucket, e.g. `chatbox-backups`.
3. Write the four values into `secrets/r2.env` (ignored by git):

   ```
   R2_ACCOUNT_ID=…
   R2_ACCESS_KEY_ID=…
   R2_SECRET_ACCESS_KEY=…
   R2_BUCKET=chatbox-backups
   ```

4. Run `sh tools/backup-nightly.sh` and confirm it prints `R2 upload complete.`

Until step 4 has run, treat "the backup is in R2" as false. Update this table when it does.

## Known limits of the restore test

- It **relaxes every `NOT NULL`** in `public` on the scratch cluster and adds columns the
  schema files do not have yet (`profiles.deleted_at`). It proves the rows load, not that
  today's constraints would accept them.
- Foreign keys are relaxed during the load so table order cannot fail it, so the test
  does **not** prove referential integrity of the dump.
- Row counts are compared, not table contents; a same-length corruption would pass.
