// Cloudflare Static Assets 只能托管 public/ 一个目录：
// 部署前把 assets/*.m3u 同步到 public/assets/，并生成 manifest.json 供 Workers 读取本地兜底源。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const sourceDir = path.join(root, 'assets');
const targetDir = path.join(root, 'public', 'assets');

fs.mkdirSync(targetDir, { recursive: true });

const present = fs.existsSync(sourceDir)
  ? fs.readdirSync(sourceDir).filter((name) => /\.m3u$/i.test(name))
  : [];

// manifest 决定直播源的优先级：越靠前，其线路越容易成为频道首播线路（服务端每台只留 5 条）。
// assets/manifest.json 里显式列出的顺序优先保留，未列出的清单再按文件名补齐，避免官方实测清单被旧清单挤掉。
let listed = [];
try {
  const raw = JSON.parse(fs.readFileSync(path.join(sourceDir, 'manifest.json'), 'utf8'));
  if (Array.isArray(raw)) listed = raw.filter((name) => typeof name === 'string' && present.includes(name));
} catch {}
const names = [...new Set([...listed, ...present.slice().sort()])];

for (const name of names) {
  fs.copyFileSync(path.join(sourceDir, name), path.join(targetDir, name));
}
fs.writeFileSync(path.join(targetDir, 'manifest.json'), `${JSON.stringify(names, null, 2)}\n`);

console.log(`[cf-assets] synced ${names.length} playlist(s) to public/assets`);
