// 直播频道二次分类回归：国际/其他大组细分子分类、父组含子分类统计、特色频道集合。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as live from './live.mjs';

const app = fs.readFileSync(new URL('./public/app.js', import.meta.url), 'utf8');
const styles = fs.readFileSync(new URL('./public/styles.css', import.meta.url), 'utf8');

function channel(name, group, url = 'https://live.example/line.m3u8') {
  return { id: `live-${name}`, name, group, tvgId: name, logo: '', lines: [{ url, source: '测试源' }] };
}

test('国际、其他大组的子分类口径完整且全部可用', () => {
  assert.deepEqual(live.LIVE_GROUP_SUBGROUPS['国际'], ['国际新闻', '国际影视', '国际音乐', '国际科教', '国际生活']);
  assert.deepEqual(live.LIVE_GROUP_SUBGROUPS['其他'], ['市县', '专业', '游戏']);
  for (const sub of live.LIVE_SUBGROUP_NAMES) {
    assert.ok(live.LIVE_ALL_GROUP_NAMES.includes(sub), `子分类 ${sub} 未加入白名单`);
  }
});

test('子分类按台名判定，旧快照无需重新采集即可生效', () => {
  assert.equal(live.classifyLiveSubGroup('Al Jazeera English', '国际'), '国际新闻');
  assert.equal(live.classifyLiveSubGroup('AMC en Espanol', '国际'), '国际影视');
  assert.equal(live.classifyLiveSubGroup('1HD Music Television', '国际'), '国际音乐');
  assert.equal(live.classifyLiveSubGroup('Discovery Channel', '国际'), '国际科教');
  assert.equal(live.classifyLiveSubGroup('Pluto TV Reality', '国际'), '国际生活');
  assert.equal(live.classifyLiveSubGroup('滁州公共', '其他'), '市县');
  assert.equal(live.classifyLiveSubGroup('静海一套', '其他'), '市县');
  assert.equal(live.classifyLiveSubGroup('东方财经', '其他'), '专业');
  assert.equal(live.classifyLiveSubGroup('七彩戏剧', '其他'), '专业');
  assert.equal(live.classifyLiveSubGroup('游戏风云', '其他'), '游戏');
  // 归不进子分类的境外台仍留在父组
  assert.equal(live.classifyLiveSubGroup('A-+ TV', '国际'), '');
  assert.equal(live.classifyLiveSubGroup('湖南卫视', '卫视'), '');

  assert.equal(live.effectiveLiveGroup(channel('BBC News', '国际')), '国际新闻');
  assert.equal(live.effectiveLiveGroup(channel('BBC News', '央视')), '央视');
  assert.equal(live.effectiveLiveGroup(channel('滁州公共', '其他')), '市县');
});

test('分组统计把子分类计入父组，并单独给出子分类清单', () => {
  const channels = [
    channel('BBC News', '国际'),
    channel('Al Jazeera English', '国际'),
    channel('CCTV-1 综合', '央视'),
    channel('湖南卫视', '卫视'),
    channel('滁州公共', '其他'),
    channel('游戏风云', '其他'),
    channel('A-+ TV', '国际'),
  ];
  const { groups, subGroups } = live.liveGroupCounts(channels);
  assert.equal(groups.find((g) => g.id === '央视').count, 1);
  assert.equal(groups.find((g) => g.id === '国际').count, 3);
  assert.equal(groups.find((g) => g.id === '其他').count, 2);
  const intl = subGroups.find((entry) => entry.parent === '国际');
  assert.deepEqual(intl.items, [{ id: '国际新闻', name: '国际新闻', count: 2 }]);
  const misc = subGroups.find((entry) => entry.parent === '其他');
  assert.deepEqual(misc.items.map((item) => item.id), ['市县', '游戏']);
});

test('查询过滤支持父组、子分类与特色频道', () => {
  const channels = [
    channel('BBC News', '国际'),
    channel('MTV Hits', '国际'),
    channel('CCTV-5 体育', '体育'),
    channel('滁州公共', '其他'),
  ];
  assert.equal(live.queryLiveChannels(channels, { group: '国际' }).total, 2);
  assert.equal(live.queryLiveChannels(channels, { group: '国际新闻' }).total, 1);
  assert.equal(live.queryLiveChannels(channels, { group: '市县' }).total, 1);
  assert.equal(live.queryLiveChannels(channels, { feature: 'world-news' }).total, 1);
  assert.equal(live.queryLiveChannels(channels, { feature: 'music' }).total, 1);
  assert.equal(live.queryLiveChannels(channels, { feature: 'sports' }).total, 1);
  // 搜索词与特色频道可叠加
  const mixed = live.queryLiveChannels(channels, { feature: 'world-news', wd: ' BBC ' });
  assert.equal(mixed.total, 1);
  // 返回给前端的行带子分类标签
  assert.equal(live.queryLiveChannels(channels, { group: '国际' }).list[0].subGroup, '国际新闻');
});

test('特色频道跨组精选，境外关键词只在国际组成员的台名上生效', () => {
  const zhNews = channel('郑州新闻综合', '地方', 'https://live.example/zz.m3u8');
  assert.deepEqual(live.liveFeatureIds(zhNews), ['city-local']);
  const intlNews = channel('Al Jazeera English', '国际');
  assert.deepEqual(live.liveFeatureIds(intlNews), ['world-news']);
  const cinema = channel('CCTV-6 电影', '影视');
  assert.ok(live.liveFeatureIds(cinema).includes('cinema'));
  const counts = live.liveFeatureCounts([zhNews, intlNews, cinema]);
  assert.equal(counts.find((item) => item.id === 'world-news').count, 1);
  assert.equal(counts.find((item) => item.id === 'cinema').count, 1);
  assert.equal(counts.find((item) => item.id === 'city-local').count, 1);
});

test('特色频道入口与子分类入口接入直播页', () => {
  assert.match(app, /id: 'liveFeatures'/);
  assert.match(app, /id: 'liveSubGroups'/);
  assert.match(app, /liveState\.feature/);
  assert.match(app, /params\.set\('feature', liveState\.feature\)/);
  assert.match(app, /channel\.subGroup \|\| channel\.group/);
  assert.match(styles, /\.live-feature-bar/);
  assert.match(styles, /\.live-sub-bar/);
  assert.match(styles, /\.pill\.feature/);
});