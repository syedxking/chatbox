#!/bin/sh
# Nightly ChatBox database backup.
#
# Cron cannot see the project's secrets, so this wrapper loads them itself and
# hands them to the exporter as environment variables — nothing is echoed, so a
# cron mail or a log file never contains a key.
#
#   crontab:  15 3 * * * /home/omes/Downloads/chatbox/tools/backup-nightly.sh >> /home/omes/Downloads/chatbox/backups/nightly.log 2>&1
#
# SUPABASE_* come from migration/.env.local (the same values the server uses).
# R2_* are optional and only needed once R2 is enabled on the Cloudflare
# account; put them in secrets/r2.env as KEY=value lines.
set -eu
cd "$(dirname "$0")/.."

if [ -f migration/.env.local ]; then
  set -a
  # shellcheck disable=SC1091
  . migration/.env.local
  set +a
fi

if [ -f secrets/r2.env ]; then
  set -a
  # shellcheck disable=SC1091
  . secrets/r2.env
  set +a
fi

mkdir -p backups
exec node tools/backup-export.mjs --out backups --keep 14
