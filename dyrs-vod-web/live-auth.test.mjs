// 直播播放入口鉴权 + 前端起播策略回归测试。
// 直播清单/分片都走本站出口，等同于播放入口，未登录必须拒绝。
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.REQUIRE_CARD = '1';
delete process.env.DISABLE_DB;
process.env.VERCEL = '1';
process.env.ALLOW_LOCAL_PROXY = '1';

const dbPath = path.join(os.tmpdir(), `qy-live-auth-${process.pid}-${Date.now()}.db`);
process.env.VOD_DB_PATH = dbPath;

const app = fs.readFileSync(new URL('./public/app.js', import.meta.url), 'utf8');

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

function close(server) {
  return new Promise((resolve) => server.close(resolve));
}

function request(port, target, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: target, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('直播代理入口：未登录 401，带有效 token 放行', async (t) => {
  const upstream = http.createServer((req, res) => {
    if (req.url === '/live.m3u8') {
      res.writeHead(200, { 'Content-Type': 'application/x-mpegURL' });
      res.end('#EXTM3U\n#EXTINF:0,-\nhttp://upstream.example/seg1.ts\n');
      return;
    }
    res.writeHead(404); res.end('not found');
  });
  const upstreamPort = await listen(upstream);
  t.after(() => close(upstream));

  const { AdminStore } = await import('./admin-store.mjs');
  const store = new AdminStore(dbPath, { initialPassword: 'admin-test-pwd' });
  store.createAccount({ username: 'liveuser', password: 'live-pass-123', days: 30 });
  const { token } = store.loginAccount('liveuser', 'live-pass-123');

  const { requestHandler } = await import('./server.mjs');
  const server = http.createServer(requestHandler);
  const port = await listen(server);
  t.after(() => close(server));

  const target = `/live-proxy.m3u8?url=http://127.0.0.1:${upstreamPort}/live.m3u8`;
  const anonymous = await request(port, target);
  assert.equal(anonymous.status, 401);
  assert.match(anonymous.body, /需要登录|账号已过期/);

  const authorized = await request(port, target, { 'X-Auth-Token': token });
  assert.equal(authorized.status, 200);
  assert.match(authorized.body, /#EXTM3U/);

  // 分片入口同样受保护：无签名且未登录时直接拒绝。
  const seg = await request(port, '/live-seg?url=http://127.0.0.1:1/x.ts&sig=deadbeef');
  assert.equal(seg.status, 401);
});

test('浏览器直接打开播放入口未授权时跳回首页弹授权，API 仍返回 401 JSON', async (t) => {
  const { requestHandler } = await import('./server.mjs');
  const server = http.createServer(requestHandler);
  const port = await listen(server);
  t.after(() => close(server));
  const nav = await request(port, '/watch.m3u8?id=cz-1&p=0', { Accept: 'text/html,application/xhtml+xml' });
  assert.equal(nav.status, 302);
  assert.equal(nav.headers.location, '/?error=auth');
  const json = await request(port, '/watch.m3u8?id=cz-1&p=0', { Accept: 'application/json' });
  assert.equal(json.status, 401);
});

test('起播前等候选线路全部探完，不用 3 秒乐观起播', () => {
  assert.doesNotMatch(app, /Promise\.race\(\[\s*\n?\s*Promise\.all\(probes\)/);
  assert.doesNotMatch(app, /setTimeout\(resolve, 3000\)/);
  assert.match(app, /Promise\.all\(\[worker\(\), worker\(\), worker\(\), worker\(\), worker\(\), worker\(\)\]\)/);
  assert.match(app, /Promise\.all\(directPromises\)/);
  assert.match(app, /正在检测线路状态/);
});

test('线路全部不可用时自动切到下一个频道并循环', () => {
  assert.match(app, /function switchToNextLiveChannel/);
  assert.match(app, /liveState\.autoSwitchTried/);
  assert.match(app, /selectLiveChannel\(next, \{ auto: true \}\)/);
  // 手动选台会清空自动换台记录，自动换台不会覆盖用户选择。
  assert.match(app, /if \(!options\.auto\) liveState\.autoSwitchTried = new Set\(\)/);
});

test('线路用尽时不会切到 -1 号线路，而是换台', () => {
  // next = -1 表示本频道没有下一条线路：必须走换台分支，
  // 否则会把 -1 当成合法下标，停在死频道上不再起播。
  assert.match(app, /if \(next >= 0 && next < channel\.lines\.length\)/);
  assert.doesNotMatch(app, /if \(next < channel\.lines\.length\)/);
});

test('播放失败提示不会被 play() 的拒绝覆盖', () => {
  assert.match(app, /video\.play\(\)\.catch\(\(\) => \{\s*\n\s*if \(video\.error\) return;/);
});

test('HTTPS 线路优先直连，直连被拒再回落本站代理', () => {
  // 直连与否由浏览器侧 CORS 探测决定：探不通就直接走代理，不让用户等一次失败播放。
  assert.match(app, /async function probeDirectUrl/);
  assert.match(app, /mode: 'cors'/);
  assert.match(app, /const canDirect = secure && liveState\.directResults\[index\] === true/);
  assert.match(app, /function retryViaProxy/);
  assert.match(app, /hls\.loadSource\(sourceUrl\(\)\)/);
});

test('服务端已探活的频道不再重复回源探测', () => {
  // 可用与失效结论都直接采纳，避免整页频道反复走代理探测占用出口带宽。
  assert.match(app, /if \(channel\.healthAlive === true\) liveState\.health\.set\(channel\.id, true\)/);
  assert.match(app, /else if \(channel\.healthAlive === false\) liveState\.health\.set\(channel\.id, false\)/);
});
