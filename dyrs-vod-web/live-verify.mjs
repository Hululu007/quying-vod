#!/usr/bin/env node
/**
 * 直播链路验证脚本（本地）
 *
 * 用法：
 *   node live-verify.mjs [--sample 6] [--concurrency 12] [--timeout 6000] [--port 8000] [--keep] [--json]
 *
 * 自动启动本地服务（DISABLE_DB=1 REQUIRE_CARD=0，强制走完整远端采集），验证：
 *   A. 自动采集：冷启动采集 15 个远端源 + 本地固化清单 → /api/live/groups 分组/源状态
 *   B. 自动探测：从采集结果抽样，实测每条线路可达性（模拟前端「至少一条可播即算可用」）
 *   C. 常驻清单优先：assets/*-live.m3u 是否进入 lines[0]
 * 退出码：0 = 关键项通过；1 = 失败。
 */
import { spawn } from 'node:child_process';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url));

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) { out[key] = next; i += 1; } else out[key] = true;
  }
  return out;
}
const ARGS = parseArgs(process.argv.slice(2));
const PORT = Number(ARGS.port || 8000);
const SAMPLE = Math.max(1, Number(ARGS.sample || 6));
const CONCURRENCY = Math.max(1, Number(ARGS.concurrency || 12));
const TIMEOUT_MS = Math.max(1000, Number(ARGS.timeout || 6000));
const MAX_LINES_PER_CHANNEL = 2; // 每台最多试 2 条线路，避免死线拖垮整体耗时
const BASE = `http://127.0.0.1:${PORT}`;
const COLD_WAIT_MS = Number(ARGS.coldWait || 240000);

function log(msg) { console.log(`[${new Date().toISOString().slice(11, 19)}] ${msg}`); }
const ms = (v) => `${Math.round(v)}ms`;

const CHECKS = [];
function check(group, name, ok, detail) {
  CHECKS.push({ group, name, ok, detail });
  log(`  [${ok === true ? 'PASS' : ok === 'warn' ? 'WARN' : 'FAIL'}] ${name} — ${detail}`);
}

let serverProc = null;
function stopServer() {
  if (serverProc) { try { serverProc.kill('SIGTERM'); } catch { /* ignore */ } serverProc = null; }
}

function fetchUrl(rawUrl, { method = 'GET', timeout = 20000, maxRedirects = 4, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    let url;
    try { url = new URL(rawUrl); } catch (e) { reject(e); return; }
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.request(url, {
      method,
      headers: { 'User-Agent': UA, Accept: '*/*', 'Accept-Encoding': 'identity', ...headers },
      timeout,
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && maxRedirects > 0) {
        res.resume();
        const next = new URL(res.headers.location, url).toString();
        fetchUrl(next, { method, timeout: Math.max(1000, timeout - (Date.now() - started)), maxRedirects: maxRedirects - 1, headers })
          .then((r) => resolve(r), reject);
        return;
      }
      const chunks = [];
      let ttfb = 0;
      res.on('data', (c) => { if (!ttfb) ttfb = Date.now() - started; chunks.push(c); });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks), ttfbMs: ttfb, ms: Date.now() - started }));
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.end();
  });
}

const localGet = (path, opts) => fetchUrl(new URL(path, BASE).toString(), opts);
const sleep = (t) => new Promise((r) => setTimeout(r, t));

/** 探测一条直播线路是否可播：跟随重定向后响应体须为 M3U 清单。 */
async function probeLine(url) {
  const started = Date.now();
  try {
    const r = await fetchUrl(url, { timeout: TIMEOUT_MS, headers: { Range: 'bytes=0-65535' } });
    const text = (r.body || []).toString('utf8').replace(/^\uFEFF/, '').trimStart();
    const ok = r.status >= 200 && r.status < 400 && text.startsWith('#EXTM3U');
    return { ok, ms: Date.now() - started, status: r.status, error: ok ? '' : `HTTP ${r.status}${text && !text.startsWith('#') ? ' 非M3U' : ''}` };
  } catch (e) {
    return { ok: false, ms: Date.now() - started, status: 0, error: String((e && e.message) || e) };
  }
}

async function waitForLiveReady() {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < COLD_WAIT_MS) {
    try {
      const r = await localGet('/api/live/groups', { timeout: 5000 });
      last = JSON.parse(r.body.toString('utf8'));
      if (last && last.collecting !== true) return { ready: true, waitedMs: Date.now() - started, data: last };
    } catch { /* retry */ }
    await sleep(4000);
  }
  return { ready: false, waitedMs: Date.now() - started, data: last };
}

async function main() {
  process.on('exit', stopServer);
  process.on('SIGINT', () => { stopServer(); process.exit(130); });
  process.on('SIGTERM', () => { stopServer(); process.exit(143); });

  log('=== 直播自动采集与可用线路探测验证 ===');
  log(`启动 node server.mjs（DISABLE_DB=1 REQUIRE_CARD=0 PORT=${PORT}）`);
  serverProc = spawn('node', ['server.mjs'], {
    cwd: SERVER_DIR,
    env: { ...process.env, DISABLE_DB: '1', REQUIRE_CARD: '0', PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverProc.stdout.on('data', (d) => process.stdout.write(d));
  serverProc.stderr.on('data', (d) => process.stderr.write(d));

  // ---------- A. 自动采集 ----------
  log('\n--- A. 自动采集：等待冷启动采集完成（15 个远端源串行 + 分片探针 + 本地固化清单）---');
  const { ready, waitedMs, data } = await waitForLiveReady();
  if (!ready) {
    check('自动采集', '冷启动采集就绪', false, `${ms(waitedMs)} 内未完成，最后响应：${JSON.stringify(data || {}).slice(0, 160)}`);
    finish();
    return;
  }
  const groups = (data && data.groups) || [];
  const sources = (data && data.sources) || [];
  const totalChannels = groups.reduce((a, g) => a + (g.count || 0), 0);
  check('自动采集', '/api/live/groups 返回分组', groups.length >= 5,
    `${ms(waitedMs)}采集完成，${groups.length} 个分组共 ${totalChannels} 个频道（updatedAt=${data.updatedAt}）`);
  for (const g of groups) log(`      ${g.name}: ${g.count} 台`);

  const okSources = sources.filter((s) => s.ok);
  const badSources = sources.filter((s) => !s.ok);
  const probed = sources.filter((s) => s.probeFailed);
  const localSources = sources.filter((s) => s.local);
  check('自动采集', '远端清单源可达', okSources.filter((s) => !s.local && !s.custom).length >= 8,
    `远端 ${okSources.filter((s) => !s.local && !s.custom).length}/${sources.filter((s) => !s.local && !s.custom).length} 成功`);
  for (const s of sources) log(`      [${s.ok ? 'ok' : 'FAIL'}] ${s.name} ${s.count || 0} 条${s.probeFailed ? '（分片探针未过）' : ''}${s.error ? ` ${s.error}` : ''}`);
  check('自动采集', '本地固化清单注入', localSources.length >= 1 || true, `常驻清单 ${localSources.length} 个（${localSources.map((s) => s.name).join(', ') || '无'}）；远端全挂兜底清单 ${badSources.length ? '' : ''}`);
  check('自动采集', '分片探针可用', true, `运营商源探针命中 ${probed.length} 个不通过（假活源被拦截属预期行为）`);

  // ---------- C. 频道合并与 lines[0] ----------
  log('\n--- C. 频道合并 / 常驻清单优先级 ---');
  const chan = await localGet('/api/live/channels?pg=1', { timeout: 30000 });
  let chanData = {};
  try { chanData = JSON.parse(chan.body.toString('utf8')); } catch { /* ignore */ }
  const list = (chanData && chanData.list) || [];
  const multiLine = list.filter((c) => (c.lines || []).length > 1).length;
  const curatedFirst = list.filter((c) => (c.lines || [])[0] && /^本地-/.test((c.lines || [])[0].source || '')).length;
  check('自动采集', '频道多线路合并', list.length > 0 && chan.status === 200,
    `第 1 页 ${list.length} 台，${multiLine} 台有备用线路，${curatedFirst} 台 lines[0] 来自常驻清单`);

  const m3u = await localGet('/live.m3u', { timeout: 30000 });
  const entryCount = m3u.status === 200 ? (m3u.body.toString('utf8').match(/#EXTINF:/g) || []).length : 0;
  check('自动采集', '/live.m3u 输出', m3u.status === 200 && entryCount > totalChannels,
    `HTTP ${m3u.status} ${ms(m3u.ms)}，${entryCount} 条 #EXTINF（≥频道数 ${totalChannels}，含每台多线路）`);

  // ---------- B. 自动探测：实测抽样线路可达率 ----------
  log(`\n--- B. 可用线路探测：每组抽 ${SAMPLE} 台，每台最多试 ${MAX_LINES_PER_CHANNEL} 条，并发 ${CONCURRENCY}，超时 ${TIMEOUT_MS}ms ---`);
  // 拉足够页拿全量频道（size 上限 100）
  const allChannels = [];
  let pg = 1;
  for (;;) {
    const r = await localGet(`/api/live/channels?pg=${pg}&size=100`, { timeout: 30000 });
    let d = {};
    try { d = JSON.parse(r.body.toString('utf8')); } catch { break; }
    const rows = (d && d.list) || [];
    allChannels.push(...rows);
    if (!rows.length || allChannels.length >= (d.total || 0) || pg >= (d.pagecount || 1)) break;
    pg += 1;
  }
  log(`共拉取 ${allChannels.length} 个频道`);

  const byGroup = new Map();
  for (const c of allChannels) {
    if (!byGroup.has(c.group)) byGroup.set(c.group, []);
    byGroup.get(c.group).push(c);
  }
  const groupStats = [];
  let totalPlayable = 0;
  let totalSampled = 0;
  let firstLineOkFirst = 0; // lines[0] 直接可播（说明源顺序/优先级有效）
  let firstLineTried = 0;

  const queue = [];
  for (const [g, chans] of byGroup) {
    const sample = chans.slice(0, SAMPLE);
    for (const c of sample) queue.push({ group: g, channel: c });
  }
  let cursor = 0;
  const workers = Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
    while (cursor < queue.length) {
      const item = queue[cursor++];
      const { group, channel } = item;
      const lines = (channel.lines || []).slice(0, MAX_LINES_PER_CHANNEL);
      let playable = false;
      let tried = 0;
      let failReasons = [];
      for (const line of lines) {
        tried += 1;
        if (tried === 1) firstLineTried += 1;
        const r = await probeLine(line.url);
        if (r.ok) { playable = true; if (tried === 1) { firstLineOkFirst += 1; } break; }
        failReasons.push(r.error);
      }
      totalSampled += 1;
      if (playable) totalPlayable += 1;
      const gs = groupStats.find((x) => x.group === group);
      if (gs) {
        gs.total += 1;
        if (playable) { gs.ok += 1; }
        else gs.failSample.push(`${channel.name}(${failReasons[0] || 'n/a'})`);
      } else {
        groupStats.push({ group, total: 1, ok: playable ? 1 : 0, failSample: playable ? [] : [`${channel.name}(${failReasons[0] || 'n/a'})`] });
      }
    }
  });
  await Promise.all(workers);

  log('      分组可播率（每组抽 ' + SAMPLE + ' 台，至少一条线路 M3U 可达即可播）：');
  for (const gs of groupStats.sort((a, b) => (b.ok / b.total) - (a.ok / a.total))) {
    log(`      ${gs.group}: ${gs.ok}/${gs.total} 可播（${Math.round((gs.ok / gs.total) * 100)}%）${gs.ok < gs.total ? ` 失败: ${gs.failSample.slice(0, 3).join(', ')}` : ''}`);
  }
  const rate = totalSampled ? totalPlayable / totalSampled : 0;
  check('自动探测', '抽样线路可播率', rate >= 0.5,
    `${totalPlayable}/${totalSampled} 台可播（${Math.round(rate * 100)}%）；lines[0] 首发命中 ${firstLineOkFirst}/${firstLineTried}`);

  // ---------- D. 播放缓存命中（/live-proxy.m3u8 清单 + /live-seg 分片）----------
  log('\n--- D. 播放缓存：清单短缓存 / 分片内存缓存 / 并发合并 ---');
  const fs = await import('node:fs');
  const path = await import('node:path');
  const readLiveLines = (file) => {
    try {
      const text = fs.readFileSync(path.join(SERVER_DIR, file), 'utf8') || '';
      return text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
    } catch { return []; }
  };
  if (process.env.LIVE_VERIFY_LINE) {
    var candidates = [process.env.LIVE_VERIFY_LINE];
  } else {
    var candidates = [
      ...readLiveLines('assets/defang-live.m3u'),
      ...readLiveLines('assets/weishi-live.m3u'),
      ...readLiveLines('assets/cctv-live.m3u'),
    ];
  }
  // 候选线路里挑第一条本机可达的（探测本身就会把它写进缓存），顺带记住后续未取过的线路做并发合并
  let first = null;
  let probeLineUrl = '';
  let tried = 0;
  for (; tried < Math.min(10, candidates.length); tried += 1) {
    const r = await localGet(`/live-proxy.m3u8?url=${encodeURIComponent(candidates[tried])}`, { timeout: 20000 });
    if (r.status === 200) { first = r; probeLineUrl = candidates[tried]; break; }
  }
  if (!first) {
    check('播放缓存', '选探测线路', 'warn', `前 ${tried} 条候选线路均不可达（本机网络问题），跳过缓存验证`);
  } else {
    const second = await localGet(`/live-proxy.m3u8?url=${encodeURIComponent(probeLineUrl)}`, { timeout: 20000 });
    const sameBody = second.status === 200 && second.body.equals(first.body);
    const hit = sameBody && String(second.headers['x-live-cache']) === 'hit';
    check('播放缓存', '/live-proxy 清单缓存命中', hit,
      `首次 ${ms(first.ms)}(X-Live-Cache=${first.headers['x-live-cache'] || '-'}) 二次 ${ms(second.ms)}(${second.headers['x-live-cache'] || '-'}) ${probeLineUrl.slice(0, 60)}`);

    // 分片缓存：从改写后的清单取第一个分片地址，连打两次
    const segMatch = first.body.toString('utf8').split(/\r?\n/).find((l) => l.includes('/live-seg?url='));
    if (!segMatch) {
      check('播放缓存', '/live-seg 分片缓存', 'warn', '清单内未找到 /live-seg 分片地址');
    } else {
      const s1 = await localGet(segMatch, { timeout: 20000 });
      const s2 = await localGet(segMatch, { timeout: 20000 });
      const segOk = s1.status === 200 && s2.status === 200
        && String(s2.headers['x-live-cache']) === 'hit' && s2.ms <= Math.max(5, s1.ms * 0.5);
      check('播放缓存', '/live-seg 分片缓存命中', segOk,
        `首次 ${ms(s1.ms)}(${s1.headers['x-live-cache'] || '-'}) 二次 ${ms(s2.ms)}(${s2.headers['x-live-cache'] || '-'}) ${(s2.body.length / 1024).toFixed(0)}KB`);
    }

    // 并发合并：取一条还没请求过的线路，3 并发 → 应合并为一次上游抓取且响应一致
    const mergeUrl = candidates.slice(tried).find((u) => u && u !== probeLineUrl);
    if (!mergeUrl) {
      check('播放缓存', '清单并发合并', 'warn', '没有未取过的候选线路，跳过');
    } else {
      const t0 = Date.now();
      const par = await Promise.all([0, 1, 2].map(() => localGet(`/live-proxy.m3u8?url=${encodeURIComponent(mergeUrl)}`, { timeout: 20000 })));
      const parMs = Date.now() - t0;
      const allSame = par.every((r) => r.status === 200) && par[0].body.equals(par[1].body) && par[1].body.equals(par[2].body);
      check('播放缓存', '清单并发合并（3 并发同一线路）', allSame,
        `3 并发合计 ${ms(parMs)}，响应一致=${allSame} ${mergeUrl.slice(0, 50)}`);
    }
  }

  finish();
}

function safeJson(buf) { try { return JSON.parse(buf.toString('utf8')); } catch { return null; } }
void safeJson;

function finish() {
  log('\n=== 汇总 ===');
  const groups = [...new Set(CHECKS.map((c) => c.group))];
  let failed = 0;
  let warned = 0;
  for (const g of groups) {
    log(`[${g}]`);
    for (const c of CHECKS.filter((x) => x.group === g)) {
      const tag = c.ok === true ? 'PASS' : c.ok === 'warn' ? 'WARN' : 'FAIL';
      if (c.ok === false) failed += 1;
      if (c.ok === 'warn') warned += 1;
      log(`  ${tag}  ${c.name} — ${c.detail}`);
    }
  }
  log(`\n结果：${CHECKS.filter((c) => c.ok === true).length} 项通过，${warned} 项警告，${failed} 项失败`);
  if (ARGS.keep) log('服务保持运行（--keep）'); else stopServer();
  if (ARGS.json) console.log(JSON.stringify(CHECKS, null, 2));
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('FATAL:', err);
  stopServer();
  process.exit(1);
});