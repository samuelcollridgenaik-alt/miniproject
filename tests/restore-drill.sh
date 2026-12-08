#!/usr/bin/env bash
# Runs against the disposable CI stack. A fresh randomly named schema isolates the restore.
set -euo pipefail
schema="verify_$(openssl rand -hex 12)"
root_sql() {
  docker compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -u root "$@"' sh "$@"
}
root_sql -e "CREATE DATABASE \`$schema\`"
trap 'root_sql -e "DROP DATABASE \`$schema\`"' EXIT
docker compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" exec mysqldump --single-transaction --quick --no-tablespaces --set-gtid-purged=OFF -u cognify cognify' | root_sql "$schema"
for table in alembic_version staff_audit announcements accounts workspaces workspace_items service_cases; do
  read -r original restored < <(root_sql -BN -e "SELECT (SELECT COUNT(*) FROM cognify.$table),(SELECT COUNT(*) FROM $schema.$table)")
  [[ "$original" -gt 0 && "$original" == "$restored" ]]
done
