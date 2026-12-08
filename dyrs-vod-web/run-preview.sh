#!/bin/sh
# 预览专用启动脚本：清空 PostgreSQL 环境变量，强制使用本地 SQLite
# 使用 env -i 创建干净环境，保留必要变量

PORT_VALUE="${PORT:-5000}"

# 进入项目目录，确保相对路径（如 data/catalog.db）正确解析
SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
cd "$SCRIPT_DIR"

# 清空所有 PostgreSQL 相关环境变量
unset DATABASE_URL
unset POSTGRES_URL
unset POSTGRES_URL_NON_POOLING
unset PGHOST
unset PGUSER
unset PGDATABASE
unset PGPASSWORD
unset PGDATABASE_URL

# 显式指定 SQLite 数据库绝对路径，避免工作目录差异
export VOD_DB_PATH="$SCRIPT_DIR/data/catalog.db"

# 使用 env -i 启动，保留 PATH 和 HOME，并设置 REQUIRE_CARD=0 关闭鉴权
exec env -i \
  HOME="$HOME" \
  PATH="$PATH" \
  PORT="${PORT:-5000}" \
  REQUIRE_CARD="0" \
  VOD_DB_PATH="$SCRIPT_DIR/data/catalog.db" \
  node "$SCRIPT_DIR/server.mjs"