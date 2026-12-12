#!/bin/sh
set -eu

# 无论从仓库根目录还是应用目录调用，都切到脚本所在目录。
cd "$(dirname "$0")"

rm -rf dist
mkdir -p dist
cp package.json package-lock.json dist/
# 复制全部运行时模块（测试文件除外），避免新增模块时漏拷导致部署缺文件
for f in *.mjs; do
  case "$f" in
    *.test.mjs) continue ;;
  esac
  cp "$f" dist/
done
cp -R public dist/public
cp -R assets dist/assets
cp -R tools dist/tools
cp run.sh dist/run.sh
chmod 755 dist/run.sh

# npm 容错配置：避免 "Exit handler never called" 等偶发故障
# 使用 npmmirror 国内镜像，平台网络更稳定；超时设大防止 ETIMEDOUT
export NPM_CONFIG_REGISTRY='https://registry.npmmirror.com/'
export NPM_CONFIG_FETCH_RETRIES=5
export NPM_CONFIG_FETCH_RETRY_FACTOR=3
export NPM_CONFIG_FETCH_RETRY_MINTIMEOUT=60000
export NPM_CONFIG_FETCH_RETRY_MAXTIMEOUT=300000
export NPM_CONFIG_PREFER_OFFLINE=true
export NPM_CONFIG_AUDIT=false
export NPM_CONFIG_FUND=false
export NPM_CONFIG_PROGRESS=false

# 优先用 npm ci（可复现），失败回退 npm install；双注册表兜底
npm ci --omit=dev --prefix dist --registry='https://registry.npmmirror.com/' \
  || npm install --omit=dev --prefix dist --registry='https://registry.npmmirror.com/' --prefer-offline \
  || npm ci --omit=dev --prefix dist --registry='https://registry.npmjs.org/' \
  || npm install --omit=dev --prefix dist --registry='https://registry.npmjs.org/' --prefer-offline
