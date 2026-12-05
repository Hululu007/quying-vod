#!/usr/bin/env node
// 直播线路全面体检：逐条探测 assets/ 精选清单里的播放地址，输出 live-health.json。
// 服务端据此把异常台排到最后、正常台排前面（见 live.mjs 的 applyLiveHealth / sortLiveM3UText）。
//
// 用法：
//   node tools/probe-live-health.mjs
//   CONCURRENCY=32 TIMEOUT_MS=4000 node tools/probe-live-health.mjs
//   FILES=mini-live.m3u,weishi-live.m3u node tools/probe-live-health.mjs
//   node tools/probe-live-health.mjs --via=https://37lfisoazrutqmvldwr.traesite.cn
//
// 输出：assets/live-health.json 与 public/assets/live-health.json（Worker 静态资源读取）。

import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { parseM3U, nameKey } from '../live.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125 Safari/537.36';
const TIMEOUT_MS = Math.max(1000, Number(process.env.TIMEOUT_MS || 4000));
const CONCURRENCY = Math.max(1, Number(process.env.CONCURRENCY || 24));
const VIA = (process.argv.find((a) => a.startsWith('--via=')) || '').slice(6).replace(/\/$/, '');
const DEFAULT_FILES = ['mini-live.m3u', 'cctv-live.m3u', 'weishi-live.m3u', 'defang-live.m3u'];
const FILES = (process.env.FILES || '')
  .split(',')
  .map((name) => name.trim())
  .filter(Boolean);
const SOURCE_FILES = FILES.length ? FILES : DEFAULT_FILES;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

function requestOnce(url, { timeout = 15000, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    let target;
    try { target = new URL(url); } catch { return reject(new Error('bad url')); }
    const lib = target.protocol === 'https:' ? https : http;
    const req = lib.request({
      hostname: target.hostname,
      port: target.port || (target.protocol === 'https:' ? 443 : 80),
      path: target.pathname + target.search,
      method: 'GET',
      headers: { 'User-Agent': UA, ...headers },
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return resolve({ redirect: new URL(res.headers.location, target).toString() });
      }
      const chunks = [];
      let size = 0;
      res.on('data', (d) => {
        size += d.length;
        if (size > MAX_RESPONSE_BYTES) {
          req.destroy(new Error('response too large'));
          return;
        }
        chunks.push(Buffer.from(d));
      });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(timeout, () => req.destroy(new Error('timeout')));
    req.end();
  });
}

async function fetchFollow(url, { timeout = TIMEOUT_MS, maxRedirects = 4, headers = {} } = {}) {
  let current = url;
  for (let i = 0; i <= maxRedirects; i += 1) {
    const res = await requestOnce(current, { timeout, headers });
    if (res.redirect) { current = res.redirect; continue; }
    return res;
  }
  throw new Error('too many redirects');
}

function firstEntry(text) {
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (/^https?:/i.test(line)) return line;
  }
  return '';
}

async function checkManifest(url) {
  const res = await fetchFollow(url, { timeout: TIMEOUT_MS, headers: { Range: 'bytes=0-131071' } });
  const text = (res.body || '').replace(/^\uFEFF/, '').trimStart();
  if (!(res.status >= 200 && res.status < 400) || !text.startsWith('#EXTM3U')) return null;
  return text;
}

// 多层校验：主清单要能解析出可用的子清单，避免「清单 200、实际已失效」。
async function probeOne(url) {
  const text = await checkManifest(url);
  if (!text) return false;
  if (!/#EXT-X-STREAM-INF/i.test(text)) return true;
  const child = firstEntry(text);
  if (!child) return false;
  return Boolean(await checkManifest(new URL(child, url).toString()));
}

async function probeViaProxy(rawUrl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${VIA}/live-proxy.m3u8?url=${encodeURIComponent(rawUrl)}`, { signal: controller.signal });
    const text = await res.text();
    return res.ok && text.replace(/^\uFEFF/, '').trimStart().startsWith('#EXTM3U');
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function probeDirect(rawUrl) {
  // 同一路源常同时存在 http/https 入口；任一枚举可用即视为可播。
  const alt = rawUrl.startsWith('http://')
    ? rawUrl.replace(/^http:/, 'https:')
    : rawUrl.replace(/^https:/, 'http:');
  for (const url of [rawUrl, alt]) {
    try { if (await probeOne(url)) return true; } catch { /* 尝试下一个协议 */ }
  }
  return false;
}

const probe = VIA ? probeViaProxy : probeDirect;

async function pool(list, size, fn) {
  let cursor = 0;
  const worker = async () => {
    while (cursor < list.length) {
      const i = cursor;
      cursor += 1;
      await fn(list[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, list.length) }, worker));
}

function readSources() {
  const rows = [];
  for (const name of SOURCE_FILES) {
    const file = path.join(ROOT, 'assets', name);
    if (!fs.existsSync(file)) {
      console.log(`  跳过（不存在）${name}`);
      continue;
    }
    try {
      const parsed = parseM3U(fs.readFileSync(file, 'utf8'), name);
      console.log(`  ${name.padEnd(18)} ${parsed.length} 条线路`);
      parsed.forEach((row) => rows.push(row));
    } catch (error) {
      console.log(`  读取失败 ${name}: ${error.message}`);
    }
  }
  return rows;
}

async function main() {
  console.log(`模式: ${VIA ? `经代理 ${VIA}` : '本机直连'} | 并发 ${CONCURRENCY} | 超时 ${TIMEOUT_MS}ms`);
  console.log('\n读取精选清单…');
  const rows = readSources();

  // 同一频道可能会在多个清单里出现：按 nameKey 合并，按 URL 去重。
  const channels = new Map();
  for (const row of rows) {
    const key = nameKey(row.name);
    const url = String(row.url || '').trim();
    if (!key || !/^https?:/i.test(url)) continue;
    if (!channels.has(key)) channels.set(key, { name: String(row.name || '').trim(), lines: new Map() });
    const channel = channels.get(key);
    if (!channel.lines.has(url)) channel.lines.set(url, null);
  }
  const urls = [];
  for (const channel of channels.values()) for (const url of channel.lines.keys()) urls.push(url);
  const uniqueUrls = [...new Set(urls)];
  console.log(`\n频道 ${channels.size} 个 | 线路 ${uniqueUrls.length} 条，开始探测…`);

  const result = new Map();
  let done = 0;
  await pool(uniqueUrls, CONCURRENCY, async (url) => {
    let ok = false;
    try { ok = await probe(url); } catch { ok = false; }
    // 单次超时不代表真的失效：失败线路隔 600ms 再试一次，降低误判。
    if (!ok) {
      await new Promise((resolve) => setTimeout(resolve, 600));
      try { ok = await probe(url); } catch { ok = false; }
    }
    result.set(url, ok);
    done += 1;
    if (done % 25 === 0 || done === uniqueUrls.length) console.log(`  进度 ${done}/${uniqueUrls.length} ...`);
  });

  const output = {};
  let aliveChannels = 0;
  let deadChannels = 0;
  for (const [key, channel] of channels) {
    const lines = {};
    let alive = false;
    for (const url of channel.lines.keys()) {
      const ok = result.get(url) === true;
      lines[url] = ok;
      if (ok) alive = true;
    }
    if (alive) aliveChannels += 1;
    else deadChannels += 1;
    output[key] = { name: channel.name, alive, lines };
  }

  const aliveLines = [...result.values()].filter(Boolean).length;
  const report = {
    generatedAt: new Date().toISOString(),
    mode: VIA ? `via ${VIA}` : 'direct',
    files: SOURCE_FILES,
    totals: {
      channels: channels.size,
      lines: uniqueUrls.length,
      aliveLines,
      deadLines: uniqueUrls.length - aliveLines,
      aliveChannels,
      deadChannels,
    },
    channels: output,
  };

  const json = `${JSON.stringify(report, null, 2)}\n`;
  fs.writeFileSync(path.join(ROOT, 'assets', 'live-health.json'), json, 'utf8');
  const publicDir = path.join(ROOT, 'public', 'assets');
  if (fs.existsSync(publicDir)) fs.writeFileSync(path.join(publicDir, 'live-health.json'), json, 'utf8');

  console.log('\n完成：');
  console.log(`  频道 ${channels.size}（正常 ${aliveChannels} / 异常 ${deadChannels}）`);
  console.log(`  线路 ${uniqueUrls.length}（可播 ${aliveLines} / 失效 ${uniqueUrls.length - aliveLines}）`);
  const dead = Object.values(output).filter((item) => !item.alive).sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  if (dead.length) {
    console.log('\n异常频道（将排到最后）：');
    for (const item of dead) console.log(`  ✗ ${item.name}`);
  }
  console.log(`\n已写入 assets/live-health.json 与 public/assets/live-health.json`);
}

main().catch((error) => { console.error('FATAL', error); process.exit(1); });
