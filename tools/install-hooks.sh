#!/usr/bin/env bash
# tools/install-hooks.sh — make this clone run .githooks/pre-commit.
#
# The hooks are versioned in .githooks/ rather than copied into .git/hooks/,
# so they cannot drift from the repository and a fix reaches everyone on pull.
# core.hooksPath is clone-local config; run this once per checkout.
# Safe to re-run.
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"

git config core.hooksPath .githooks
chmod +x .githooks/pre-commit

echo "core.hooksPath = $(git config core.hooksPath)"
echo "hooks: $(ls .githooks | tr '\n' ' ')"
