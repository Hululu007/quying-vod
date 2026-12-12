#!/bin/sh
# 预览专用启动脚本：使用构建产物 dist/（已含依赖），强制 SQLite，清理 PG 环境变量

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
cd "$SCRIPT_DIR"

# 设置 SQLite 路径和预览变量
export VOD_DB_PATH="$SCRIPT_DIR/data/catalog.db"
export PORT="${PORT:-5000}"
export REQUIRE_CARD="0"

# 使用 env -i 完全清空环境，只保留必要的变量
exec env -i \
  HOME="$HOME" \
  PATH="$PATH" \
  VOD_DB_PATH="$VOD_DB_PATH" \
  PORT="$PORT" \
  REQUIRE_CARD="$REQUIRE_CARD" \
  NODE_ENV="development" \
  SCHEDULED_COLLECT="0" \
  EMAIL_VERIFY="0" \
  bash "$SCRIPT_DIR/dist/run.sh" -p "$PORT"
