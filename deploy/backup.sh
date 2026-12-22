#!/usr/bin/env bash
# LinearGo 局域网一键备份脚本（导出 PostgreSQL 与附件卷至 ../backups）
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
BACKUP_DIR="$ROOT_DIR/backups"
TS="$(date +%Y%m%d-%H%M%S)"

mkdir -p "$BACKUP_DIR"

echo "开始备份数据库..."
docker compose -f "$SCRIPT_DIR/docker-compose.yml" exec -T lineargo-db \
  pg_dump -U "${POSTGRES_USER:-lineargo}" -d "${POSTGRES_DB:-lineargo}" -Fc > "$BACKUP_DIR/db-$TS.dump"

echo "开始备份附件卷..."
docker run --rm \
  -v lineargo_lineargo_uploads:/data/uploads:ro \
  -v "$BACKUP_DIR":/backups \
  alpine tar czf "/backups/uploads-$TS.tar.gz" -C /data uploads

cat > "$BACKUP_DIR/latest.json" <<EOF
{
  "lastBackupAt": "$(date -Iseconds)",
  "dbFile": "db-$TS.dump",
  "uploadsFile": "uploads-$TS.tar.gz",
  "status": "ok"
}
EOF

# 默认保留最近 14 份
ls -1t "$BACKUP_DIR"/db-*.dump 2>/dev/null | tail -n +15 | xargs -r rm -f
ls -1t "$BACKUP_DIR"/uploads-*.tar.gz 2>/dev/null | tail -n +15 | xargs -r rm -f

echo "备份完成: $BACKUP_DIR (时间戳 $TS)"
