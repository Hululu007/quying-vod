#!/bin/sh
set -eu

# 无论从仓库根目录还是应用目录调用，都切到脚本所在目录。
cd "$(dirname "$0")"

rm -rf dist
mkdir -p dist
cp package.json package-lock.json server.mjs live.mjs runtime.mjs password.mjs catalog-store.mjs admin-store.mjs pg-store.mjs db-layer.mjs sqlite-compat.mjs dist/
cp -R public dist/public
cp -R assets dist/assets
cp -R tools dist/tools
cp run.sh dist/run.sh
chmod 755 dist/run.sh

# npm 容错配置：避免 "Exit handler never called" 等偶发故障
export NPM_CONFIG_REGISTRY='https://registry.npmjs.org/'
export NPM_CONFIG_FETCH_RETRIES=3
export NPM_CONFIG_FETCH_RETRY_FACTOR=2
export NPM_CONFIG_FETCH_RETRY_MINTIMEOUT=10000
export NPM_CONFIG_PREFER_OFFLINE=true
export NPM_CONFIG_AUDIT=false
export NPM_CONFIG_FUND=false

# 优先用 npm ci（可复现），失败回退 npm install
npm ci --omit=dev --prefix dist --registry='https://registry.npmjs.org/' \
  || npm install --omit=dev --prefix dist --registry='https://registry.npmjs.org/' --prefer-offline
