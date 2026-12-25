#!/usr/bin/env bash
# Makes an empty database change named by the time, so two people adding one never clash:
#   scripts/new-migration.sh sprint goals   ->   db/migrations/20270115093000_sprint_goals.sql
set -euo pipefail
name=$(echo "$*" | tr '[:upper:]' '[:lower:]' | tr -cs 'a-z0-9' '_' | sed 's/^_//; s/_$//')
[ -n "$name" ] || { echo "Usage: scripts/new-migration.sh WHAT IT DOES" >&2; exit 1; }
file=$(cd "$(dirname "$0")/.." && pwd)/db/migrations/$(date -u +%Y%m%d%H%M%S)_$name.sql
cat > "$file" <<'SQL'
-- Why this is needed.
-- Only add: tables, columns with a default, indexes. If something must go or change, see "Small and major
-- changes" in docs/ENGINE.md.
SQL
echo "$file"
