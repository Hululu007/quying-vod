import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

// 线上默认强制卡密；测试聚焦公开行为，显式关闭授权。
process.env.REQUIRE_CARD = '0';

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

function close(server) {
  return new Promise((resolve) => server.close(resolve));
}

async function get(port, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('服务端代理端点：改写 m3u8 绝对分片 URL 走同源代理', async (t) => {
  const upstream = http.createServer((req, res) => {
    if (req.url === '/live.m3u8') {
      res.writeHead(200, { 'Content-Type': 'application/x-mpegURL' });
      res.end('#EXTM3U\n#EXTINF:0,-\nhttp://upstream.example/seg1.ts\n#EXTINF:0,-\n/seg2.ts\n');
      return;
    }
    res.writeHead(404); res.end('not found');
  });
  const upstreamPort = await listen(upstream);
  t.after(() => close(upstream));

  process.env.DISABLE_DB = '1';
  process.env.VERCEL = '1';
  process.env.ALLOW_LOCAL_PROXY = '1';
  const { requestHandler } = await import('./server.mjs');
  const app = http.createServer(requestHandler);
  const appPort = await listen(app);
  t.after(() => close(app));

  const r = await get(appPort, `/live-proxy.m3u8?url=http://127.0.0.1:${upstreamPort}/live.m3u8`);
  assert.equal(r.status, 200);
  assert.match(r.body, /\/live-seg\?url=http%3A%2F%2Fupstream\.example%2Fseg1\.ts/);
  const re = new RegExp(`/live-seg\\?url=http%3A%2F%2F127\\.0\\.0\\.1%3A${upstreamPort}%2Fseg2\\.ts`);
  assert.match(r.body, re);
});

test('服务端代理端点：拒绝内网 IP 的 SSRF 请求', async (t) => {
  process.env.DISABLE_DB = '1';
  process.env.VERCEL = '1';
  delete process.env.ALLOW_LOCAL_PROXY;
  const { requestHandler } = await import('./server.mjs');
  const app = http.createServer(requestHandler);
  const appPort = await listen(app);
  t.after(() => close(app));

  const r = await get(appPort, '/live-proxy.m3u8?url=http://127.0.0.1:8080/secret.m3u8');
  assert.equal(r.status, 403);
});

test('HTTPS 页面上前端自动把 HTTP 直播线路包一层同源代理', async () => {
  const fs = await import('node:fs');
  const app = fs.readFileSync(new URL('./public/app.js', import.meta.url), 'utf8');
  assert.match(app, /liveProxy|protocol !== .https:.*startsWith.*http:/);
});

test('代理跟随跨域 302 到 CDN 清单并改写分片地址', async (t) => {
  const upstream = http.createServer((req, res) => {
    if (req.url === '/redir.m3u8') {
      res.writeHead(302, { Location: `/cdn.m3u8` });
      res.end();
      return;
    }
    if (req.url === '/cdn.m3u8') {
      res.writeHead(200, { 'Content-Type': 'application/x-mpegURL' });
      res.end('#EXTM3U\n#EXTINF:0,-\nhttp://cdn.example/seg.ts\n');
      return;
    }
    res.writeHead(404); res.end('not found');
  });
  const upstreamPort = await listen(upstream);
  t.after(() => close(upstream));

  process.env.DISABLE_DB = '1';
  process.env.VERCEL = '1';
  process.env.ALLOW_LOCAL_PROXY = '1';
  const { requestHandler } = await import('./server.mjs');
  const app = http.createServer(requestHandler);
  const appPort = await listen(app);
  t.after(() => close(app));

  const r = await get(appPort, `/live-proxy.m3u8?url=http://127.0.0.1:${upstreamPort}/redir.m3u8`);
  assert.equal(r.status, 200);
  assert.match(r.body, /\/live-seg\?url=http%3A%2F%2Fcdn\.example%2Fseg\.ts/);
});

test('二级子清单经 /live-seg 返回时，相对分片解析为上游绝对地址并签名代理', async (t) => {
  const upstream = http.createServer((req, res) => {
    if (req.url === '/master.m3u8') {
      res.writeHead(200, { 'Content-Type': 'application/x-mpegURL' });
      res.end('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\n/variant.m3u8\n');
      return;
    }
    if (req.url === '/variant.m3u8') {
      res.writeHead(200, { 'Content-Type': 'application/x-mpegURL' });
      res.end('#EXTM3U\n#EXTINF:4,\n../shared/seg.ts\n');
      return;
    }
    res.writeHead(404); res.end('not found');
  });
  const upstreamPort = await listen(upstream);
  t.after(() => close(upstream));

  process.env.DISABLE_DB = '1';
  process.env.VERCEL = '1';
  process.env.ALLOW_LOCAL_PROXY = '1';
  const { requestHandler } = await import('./server.mjs');
  const app = http.createServer(requestHandler);
  const appPort = await listen(app);
  t.after(() => close(app));

  const master = await get(appPort, `/live-proxy.m3u8?url=http://127.0.0.1:${upstreamPort}/master.m3u8`);
  assert.equal(master.status, 200);
  const variantPath = master.body.match(/\/live-seg\?url=[^\s]+/)[0];
  assert.ok(variantPath, '主清单变体应改写为本站 /live-seg 链接');

  const sub = await get(appPort, variantPath);
  assert.equal(sub.status, 200);
  assert.match(sub.headers['content-type'], /mpegurl/i);
  // 相对分片已按上游子清单地址解析，并改写为本站签名代理链接
  const segRe = new RegExp(`/live-seg\\?url=http%3A%2F%2F127\\.0\\.0\\.1%3A${upstreamPort}%2Fshared%2Fseg\\.ts`);
  assert.match(sub.body, segRe);
  assert.doesNotMatch(sub.body, /\.\.\/shared/);
});

test('清单前导注释空行不影响 m3u8 判定', async (t) => {
  const upstream = http.createServer((req, res) => {
    if (req.url === '/list.m3u8') {
      res.writeHead(200, { 'Content-Type': 'application/x-mpegURL' });
      res.end('# vendor comment\n\n#EXTM3U\n#EXTINF:0,-\nhttp://upstream.example/seg.ts\n');
      return;
    }
    res.writeHead(404); res.end('not found');
  });
  const upstreamPort = await listen(upstream);
  t.after(() => close(upstream));

  process.env.DISABLE_DB = '1';
  process.env.VERCEL = '1';
  process.env.ALLOW_LOCAL_PROXY = '1';
  const { requestHandler } = await import('./server.mjs');
  const app = http.createServer(requestHandler);
  const appPort = await listen(app);
  t.after(() => close(app));

  const r = await get(appPort, `/live-proxy.m3u8?url=http://127.0.0.1:${upstreamPort}/list.m3u8`);
  assert.equal(r.status, 200);
  assert.match(r.body, /#EXTM3U/);
});
