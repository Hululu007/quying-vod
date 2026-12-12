import test from 'node:test';
import assert from 'node:assert/strict';

const live = await import('./live.mjs').catch(() => ({}));

test('解析 EXTINF 属性、频道名和 URL，并跳过不支持的协议', () => {
  assert.equal(typeof live.parseM3U, 'function');
  const rows = live.parseM3U(`#EXTM3U\n#EXTINF:-1 tvg-id="cctv1" tvg-logo="https://img.example/cctv1.png" group-title="央视",CCTV-1 综合\nhttps://live.example/cctv1.m3u8\n#EXTINF:-1 group-title="体育",CCTV-5 体育\nrtmp://live.example/cctv5\n#EXTINF:-1,组播频道\nudp://239.0.0.1:1234\n`, '主力源');
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], {
    name: 'CCTV-1 综合',
    tvgId: 'cctv1',
    logo: 'https://img.example/cctv1.png',
    rawGroup: '央视',
    group: '央视',
    url: 'https://live.example/cctv1.m3u8',
    source: '主力源',
  });
});

test('IPv6 媒体地址在解析层丢弃（生产环境仅 IPv4 出网）', () => {
  const rows = live.parseM3U(
    '#EXTM3U\n'
    + '#EXTINF:-1 group-title="地方",IPv6 台\nhttp://[2001:db8::1]:8080/live/index.m3u8\n'
    + '#EXTINF:-1 group-title="卫视",IPv4 台\nhttps://198.51.100.9/live/index.m3u8\n',
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, 'IPv4 台');
});

test('默认源清单包含 yonsm 公网精选与 Guovin 测速产物', () => {
  const urls = live.DEFAULT_LIVE_SOURCES.map((s) => s.url);
  assert.ok(urls.includes('https://yonsm.github.io/IPTV/online/gwjx.m3u8'));
  assert.ok(urls.some((u) => u.includes('Guovin/iptv-api')));
  // 已实测淘汰的源不得回流
  for (const bad of live.DISABLED_LIVE_SOURCES) assert.ok(!urls.includes(bad.url));
});

test('解析逗号属性值与未加引号的 group-title', () => {
  assert.equal(typeof live.parseM3U, 'function');
  const rows = live.parseM3U(`#EXTM3U\n#EXTINF:-1 tvg-name="Channel, One" group-title=Sports,Channel, One\nhttp://live.example/one.m3u8\n`);
  assert.equal(rows[0].name, 'Channel, One');
  assert.equal(rows[0].rawGroup, 'Sports');
  assert.equal(rows[0].group, '体育');
});
test('同名频道按规范化名称合并并保留不同线路', () => {
  assert.equal(typeof live.mergeLiveChannels, 'function');
  const channels = live.mergeLiveChannels([
    { name: 'CCTV-1 综合', rawGroup: '央视', group: '央视', url: 'https://a.example/1.m3u8', source: '甲', logo: 'https://img.example/1.png', tvgId: 'cctv1' },
    { name: ' cctv1综合 ', rawGroup: '央视', group: '央视', url: 'https://b.example/1.m3u8', source: '乙', logo: '', tvgId: '' },
    { name: 'CCTV1 综合', rawGroup: '央视', group: '央视', url: 'https://a.example/1.m3u8', source: '丙', logo: '', tvgId: '' },
  ]);
  assert.equal(channels.length, 1);
  assert.match(channels[0].id, /^live-[a-f0-9]{16}$/);
  assert.equal(channels[0].name, 'CCTV-1 综合');
  assert.equal(channels[0].logo, 'https://img.example/1.png');
  assert.deepEqual(channels[0].lines.map((line) => line.url), ['https://a.example/1.m3u8', 'https://b.example/1.m3u8']);
});

test('英文与中文分组归类到标准分类', () => {
  assert.equal(typeof live.classifyLiveGroup, 'function');
  assert.equal(live.classifyLiveGroup('NBA TV', 'Sports'), '体育');
  assert.equal(live.classifyLiveGroup('Movie Channel', 'Movies'), '影视');
  assert.equal(live.classifyLiveGroup('Cartoon TV', 'Kids'), '少儿');
  assert.equal(live.classifyLiveGroup('凤凰卫视', '港澳台'), '港澳台');
  assert.equal(live.classifyLiveGroup('湖南卫视', ''), '卫视');
  assert.equal(live.classifyLiveGroup('安徽卫视', '央视'), '卫视');
  assert.equal(live.classifyLiveGroup('未知频道', '自定义'), '其他');
});

test('直播频道查询支持分组、规范化搜索与分页', () => {
  assert.equal(typeof live.queryLiveChannels, 'function');
  const channels = live.mergeLiveChannels([
    { name: 'CCTV-1 综合', group: '央视', url: 'https://a.example/1.m3u8', source: '甲' },
    { name: 'CCTV-2 财经', group: '央视', url: 'https://a.example/2.m3u8', source: '甲' },
    { name: '湖南卫视', group: '卫视', url: 'https://a.example/hn.m3u8', source: '甲' },
  ]);
  const result = live.queryLiveChannels(channels, { group: '央视', wd: 'cctv ', page: 1, size: 1 });
  assert.equal(result.total, 2);
  assert.equal(result.pagecount, 2);
  assert.equal(result.list.length, 1);
  assert.equal(result.list[0].group, '央视');
});

test('采集器合并成功源并记录失败源', async () => {
  assert.equal(typeof live.LiveCollector, 'function');
  const collector = new live.LiveCollector({
    sources: [{ name: '好源', url: 'https://good.example/list.m3u' }, { name: '坏源', url: 'https://bad.example/list.m3u' }],
    disableLocal: true,
    fetchText: async (url) => {
      if (url.includes('bad')) throw new Error('403 Forbidden');
      return '#EXTM3U\n#EXTINF:-1 group-title="央视",CCTV1\nhttps://live.example/cctv1.m3u8\n';
    },
  });
  const snapshot = await collector.getSnapshot();
  assert.equal(snapshot.channels.length, 1);
  assert.equal(snapshot.stale, false);
  assert.deepEqual(snapshot.sources.map((s) => [s.name, s.ok]), [['好源', true], ['坏源', false]]);
  assert.match(snapshot.sources[1].error, /403/);
  assert.equal(snapshot.groups.find((g) => g.name === '央视').count, 1);
});

test('全部源失败且无旧快照时抛出错误', async () => {
  assert.equal(typeof live.LiveCollector, 'function');
  const collector = new live.LiveCollector({
    sources: [{ name: '坏源', url: 'https://bad.example/list.m3u' }],
    fetchText: async () => { throw new Error(' unavailable '); },
    disableLocal: true,
  });
  await assert.rejects(() => collector.getSnapshot(), /所有直播清单源暂不可用/);
});

test('远端全挂时 assets/ 本地 m3u 自动兜底', async (t) => {
  assert.equal(typeof live.LiveCollector, 'function');
  const fs = await import('node:fs');
  const path = await import('node:path');
  // 先清掉 assets/ 与 public/assets/ 里的真文件，确保测试完全受控
  const localDir = path.join(import.meta.dirname, 'assets');
  const publicLocalDir = path.join(import.meta.dirname, 'public', 'assets');
  const isolate = (dir) => {
    const saved = [];
    if (!fs.existsSync(dir)) return saved;
    for (const f of fs.readdirSync(dir)) {
      const full = path.join(dir, f);
      saved.push({ name: f, data: fs.readFileSync(full) });
    }
    fs.rmSync(dir, { recursive: true });
    return saved;
  };
  const restore = (dir, saved) => {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    for (const s of saved) {
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, s.name), s.data);
      } catch {}
    }
  };
  const savedFiles = isolate(localDir);
  const savedPublicFiles = isolate(publicLocalDir);
  fs.mkdirSync(localDir, { recursive: true });
  fs.writeFileSync(path.join(localDir, 'iptv4.m3u'),
    '#EXTM3U\n#EXTINF:-1 group-title="央视",CCTV1\nhttps://local.example/cctv1.m3u8\n');
  t.after(() => {
    restore(localDir, savedFiles);
    restore(publicLocalDir, savedPublicFiles);
  });

  const collector = new live.LiveCollector({
    sources: [{ name: '坏源', url: 'https://bad.example/list.m3u' }],
    fetchText: async () => { throw new Error(' down '); },
    ttl: 0,
  });
  const snapshot = await collector.getSnapshot({ force: true });
  assert.equal(snapshot.stale, true);
  assert.equal(snapshot.channels.length, 1);
  assert.equal(snapshot.channels[0].name, 'CCTV1');
  const localSource = snapshot.sources.find((s) => s.local);
  assert.ok(localSource);
  assert.match(localSource.name, /本地/);
});

test('缓存内不重复采集，强制刷新会重新拉取', async () => {
  assert.equal(typeof live.LiveCollector, 'function');
  let calls = 0;
  const collector = new live.LiveCollector({
    sources: [{ name: '源', url: 'https://good.example/list.m3u' }],
    ttl: 3600000,
    fetchText: async () => {
      calls += 1;
      return '#EXTM3U\n#EXTINF:-1,测试频道\nhttps://live.example/test.m3u8\n';
    },
  });
  await Promise.all([collector.getSnapshot(), collector.getSnapshot()]);
  await collector.getSnapshot();
  assert.equal(calls, 1);
  await collector.getSnapshot({ force: true });
  assert.equal(calls, 2);
});

test('并发调用不共享 Promise：慢采集时第二个调用轮询拿结果，且只采集一次', async () => {
  let calls = 0;
  const collector = new live.LiveCollector({
    sources: [{ name: '源', url: 'https://good.example/list.m3u' }],
    ttl: 3600000,
    disableLocal: true,
    fetchText: async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 600));
      return '#EXTM3U\n#EXTINF:-1,测试频道\nhttps://live.example/test.m3u8\n';
    },
  });
  const [a, b] = await Promise.all([collector.getSnapshot(), collector.getSnapshot()]);
  assert.equal(a.channels.length, 1);
  assert.equal(b.channels.length, 1);
  assert.equal(calls, 1);
});

test('卡死的 inflight 被丢弃并重新采集（Workers 源请求结束后 Promise 永不 settle）', async () => {
  let calls = 0;
  const collector = new live.LiveCollector({
    sources: [{ name: '源', url: 'https://good.example/list.m3u' }],
    ttl: 3600000,
    disableLocal: true,
    fetchText: async () => {
      calls += 1;
      return '#EXTM3U\n#EXTINF:-1,测试频道\nhttps://live.example/test.m3u8\n';
    },
  });
  // 模拟源请求已结束、finally 被丢弃的卡死 inflight：必须自愈重采而不是await一个永不settle的Promise
  collector.inflight = new Promise(() => {});
  collector.inflightStarted = Date.now() - 121000;
  const snapshot = await collector.getSnapshot();
  assert.equal(snapshot.channels.length, 1);
  assert.equal(calls, 1);
});

test('直播快照持久化：冷启动复用库内快照，采集后写回', async () => {
  const persistedSnapshot = {
    updatedAt: new Date().toISOString(),
    channels: [{ name: 'CCTV1', group: '央视', lines: [{ url: 'https://a.example/1.m3u8' }] }],
    groups: [{ id: '央视', name: '央视', count: 1 }],
    sources: [],
  };
  let calls = 0;
  let saved = null;
  const fetchText = async () => {
    calls += 1;
    return '#EXTM3U\n#EXTINF:-1,测试频道\nhttps://live.example/test.m3u8\n';
  };
  // 库内有 TTL 内快照：直接命中，不采集、不写库。
  const warm = new live.LiveCollector({
    sources: [{ name: '源', url: 'https://good.example/list.m3u' }],
    ttl: 3600000,
    disableLocal: true,
    fetchText,
    loadPersisted: async () => persistedSnapshot,
    persist: async (snapshot) => { saved = snapshot; },
  });
  const hit = await warm.getSnapshot();
  assert.equal(hit.channels[0].name, 'CCTV1');
  assert.equal(calls, 0);
  assert.equal(saved, null);

  // 库内无快照：采集成功后写回数据库。
  const cold = new live.LiveCollector({
    sources: [{ name: '源', url: 'https://good.example/list.m3u' }],
    ttl: 3600000,
    disableLocal: true,
    fetchText,
    loadPersisted: async () => null,
    persist: async (snapshot) => { saved = snapshot; },
  });
  const fresh = await cold.getSnapshot();
  assert.equal(fresh.channels.length, 1);
  assert.equal(calls, 1);
  assert.ok(saved && Array.isArray(saved.channels) && saved.channels.length === 1);
});

test('生成合并 M3U 时保留同名的多条线路', () => {
  assert.equal(typeof live.buildLiveM3U, 'function');
  const channels = live.mergeLiveChannels([
    { name: 'CCTV1', tvgId: 'cctv1', group: '央视', url: 'https://a.example/1.m3u8', source: '甲' },
    { name: 'CCTV1', tvgId: 'cctv1', group: '央视', url: 'https://b.example/1.m3u8', source: '乙' },
  ]);
  const output = live.buildLiveM3U(channels);
  assert.match(output, /^#EXTM3U x-tvg-url="http:\/\/epg\.51zmt\.top:8000\/e\.xml"/);
  assert.equal((output.match(/#EXTINF:/g) || []).length, 2);
  assert.match(output, /group-title="央视"/);
});

test('迷你精选清单只保留央视/卫视/地方并限制线路数', () => {
  assert.equal(typeof live.buildLiveMiniM3U, 'function');
  const channels = live.mergeLiveChannels([
    { name: 'CCTV1', group: '央视', url: 'https://a.example/1.m3u8' },
    { name: 'CCTV1', group: '央视', url: 'https://b.example/1.m3u8' },
    { name: 'CCTV1', group: '央视', url: 'https://c.example/1.m3u8' },
    { name: 'CCTV2', group: '央视', url: 'https://a.example/2.m3u8' },
    { name: '湖南卫视', group: '卫视', url: 'https://a.example/hn.m3u8' },
    { name: '北京新闻', group: '地方', url: 'https://a.example/bj.m3u8' },
    { name: '某体育台', group: '体育', url: 'https://a.example/sport.m3u8' },
  ]);
  const output = live.buildLiveMiniM3U(channels);
  const entries = output.match(/#EXTINF:/g) || [];
  // CCTV1 三条线路只保留 2 条，CCTV2/湖南卫视/北京新闻各 1 条，体育台被剔除
  assert.equal(entries.length, 5);
  assert.ok(!/某体育台/.test(output));
  const order = output.match(/,([^\n]+)\n/g) || [];
  assert.match(order[0], /CCTV1/);
  assert.match(order[2], /CCTV2/);
});

test('台名与 URL 频道标识一致性校验（拦截 cctv5p 顶替 CCTV-5）', () => {
  assert.equal(typeof live.isChannelLineConsistent, 'function');
  assert.equal(live.isChannelLineConsistent('CCTV-5', 'http://38.75.136.137:98/gslb/dsdqpub/cctv5p.m3u8?auth=testpub'), false);
  assert.equal(live.isChannelLineConsistent('CCTV-5+', 'http://38.75.136.137:98/gslb/dsdqpub/cctv5p.m3u8?auth=testpub'), true);
  assert.equal(live.isChannelLineConsistent('CCTV-5', 'http://107.150.60.122/live/cctv5hd.m3u8'), true);
  assert.equal(live.isChannelLineConsistent('CCTV-1', 'http://192.151.150.154/live/cctv1hd.m3u8'), true);
  assert.equal(live.isChannelLineConsistent('CCTV-1', 'http://198.204.228.26/live/cctv6hd.m3u8'), false);
  assert.equal(live.isChannelLineConsistent('CCTV-13', 'http://120.76.248.139/live/bfgd/4200000067.m3u8'), true);
});

test('mergeLiveChannels 丢弃台名与 URL 不一致的错标线路', () => {
  const channels = live.mergeLiveChannels([
    { name: 'CCTV-5', url: 'http://38.75.136.137:98/gslb/dsdqpub/cctv5p.m3u8?auth=testpub', source: 'a' },
    { name: 'CCTV-5', url: 'http://107.150.60.122/live/cctv5hd.m3u8', source: 'a' },
  ]);
  const c5 = channels.find((c) => c.name === 'CCTV-5');
  assert.deepEqual(c5.lines.map((l) => l.url), ['http://107.150.60.122/live/cctv5hd.m3u8']);
});
