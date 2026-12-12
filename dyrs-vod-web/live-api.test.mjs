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

async function getJson(port, path) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`);
  return { status: response.status, body: await response.json() };
}

test('直播 API 返回分组、分页频道和 TVBox 直播配置', async (t) => {
  const upstream = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('#EXTM3U\n'
      + '#EXTINF:-1 group-title="央视",CCTV1\nhttps://a.example/cctv1.m3u8\n'
      + '#EXTINF:-1 group-title="央视",CCTV2\nhttps://a.example/cctv2.m3u8\n'
      + '#EXTINF:-1 group-title="Sports",NBA TV\nhttps://a.example/nba.m3u8\n'
      + '#EXTINF:-1 group-title="Intl",BBC News\nhttps://a.example/bbc.m3u8\n'
      + '#EXTINF:-1 group-title="Intl",Al Jazeera English\nhttps://a.example/aljazeera.m3u8\n'
      + '#EXTINF:-1 group-title="Intl",Discovery Channel\nhttps://a.example/discovery.m3u8\n'
      + '#EXTINF:-1 group-title="Intl",MTV Hits\nhttps://a.example/mtv.m3u8\n'
      + '#EXTINF:-1,滁州公共\nhttps://a.example/chuzhou.m3u8\n'
      + '#EXTINF:-1,东方财经\nhttps://a.example/dfcai.m3u8\n'
      + '#EXTINF:-1,游戏风云\nhttps://a.example/gamefy.m3u8\n');
  });
  const upstreamPort = await listen(upstream);
  t.after(() => close(upstream));

  process.env.DISABLE_DB = '1';
  process.env.VERCEL = '1';
  process.env.LIVE_DISABLE_LOCAL = '1';
  process.env.LIVE_SOURCES = `http://127.0.0.1:${upstreamPort}/list.m3u`;
  const { requestHandler } = await import('./server.mjs');
  const app = http.createServer(requestHandler);
  const appPort = await listen(app);
  t.after(() => close(app));

  const groups = await getJson(appPort, '/api/live/groups');
  assert.equal(groups.status, 200);
  assert.equal(groups.body.ok, true);
  assert.equal(groups.body.total, 10);
  assert.equal(groups.body.groups.find((g) => g.name === '央视').count, 2);
  // 国际/其他两个大组现在带子分类数量
  const intlSub = groups.body.subGroups.find((entry) => entry.parent === '国际');
  assert.deepEqual(intlSub.items.map((item) => [item.id, item.count]), [
    ['国际新闻', 2], ['国际音乐', 1], ['国际科教', 1],
  ]);
  const miscSub = groups.body.subGroups.find((entry) => entry.parent === '其他');
  assert.deepEqual(miscSub.items.map((item) => [item.id, item.count]), [
    ['市县', 1], ['专业', 1], ['游戏', 1],
  ]);
  const featureCount = (id) => groups.body.features.find((item) => item.id === id).count;
  assert.equal(featureCount('world-news'), 2);
  assert.equal(featureCount('music'), 1);
  assert.equal(featureCount('city-local'), 1);

  const page = await getJson(appPort, '/api/live/channels?group=%E5%A4%AE%E8%A7%86&wd=cctv&pg=2&size=1');
  assert.equal(page.status, 200);
  assert.equal(page.body.total, 2);
  assert.equal(page.body.page, 2);
  assert.equal(page.body.pagecount, 2);
  assert.equal(page.body.list.length, 1);
  assert.equal(page.body.list[0].lines[0].url.startsWith('https://'), true);

  // 父组含子分类，子分类单独过滤
  const intlAll = await getJson(appPort, '/api/live/channels?group=' + encodeURIComponent('国际'));
  assert.equal(intlAll.body.total, 4);
  assert.equal(intlAll.body.list[0].subGroup, '国际新闻');
  const intlNews = await getJson(appPort, '/api/live/channels?group=' + encodeURIComponent('国际新闻'));
  assert.equal(intlNews.body.total, 2);
  const county = await getJson(appPort, '/api/live/channels?group=' + encodeURIComponent('市县'));
  assert.equal(county.body.total, 1);
  assert.equal(county.body.list[0].name, '滁州公共');

  // 特色频道：跨大组精选，只按台名收录时不把中文台卷进来
  const newsFeature = await getJson(appPort, '/api/live/channels?feature=world-news');
  assert.equal(newsFeature.body.total, 2);
  const gameFeature = await getJson(appPort, '/api/live/channels?feature=game');
  assert.equal(gameFeature.body.total, 1);
  const badFeature = await getJson(appPort, '/api/live/channels?feature=nope');
  assert.equal(badFeature.status, 400);
  const badGroup = await getJson(appPort, '/api/live/channels?group=' + encodeURIComponent('国际新闻') + 'x');
  assert.equal(badGroup.status, 400);

  const tvbox = await getJson(appPort, '/api/vod/tvbox');
  assert.equal(tvbox.status, 200);
  assert.equal(tvbox.body.lives.length, 1);
  assert.match(tvbox.body.lives[0].url, /\/live\.m3u$/);
});

