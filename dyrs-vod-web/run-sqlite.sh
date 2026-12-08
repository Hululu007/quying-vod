#!/bin/sh
# 强制使用本地 SQLite：清空所有 PostgreSQL 相关环境变量
unset DATABASE_URL
unset POSTGRES_URL
unset POSTGRES_URL_NON_POOLING
unset PGHOST
unset PGUSER
unset PGDATABASE
unset PGPASSWORD
unset PGDATABASE_URL

# 设置端口（默认 5000）
PORT_VALUE="${PORT:-5000}"
export PORT="$PORT_VALUE"

exec node "$(dirname "$0")/server.mjs"