// 直播频道去重回归：同台不同名/不同画质/省份前缀/中英别名合并为一张卡片，多条线路保留。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { nameKey, mergeLiveChannels } from './live.mjs';

const url = (id) => `https://live.example/${id}.m3u8`;

test('nameKey 归一画质/频道后缀、省份前缀与「新闻综合」写法', () => {
  assert.equal(nameKey('浙江钱江频道'), nameKey('浙江钱江'));
  assert.equal(nameKey('浙江钱江高清'), nameKey('浙江钱江'));
  assert.equal(nameKey('昌黎综合频道'), nameKey('昌黎综合'));
  assert.equal(nameKey('江苏南京新闻综合'), nameKey('南京新闻综合'));
  assert.equal(nameKey('浙江萧山新闻综合'), nameKey('萧山综合'));
  // 泛词开头的台名不剥省份，避免「北京新闻综合」「上海新闻综合」撞成一个 key。
  assert.notEqual(nameKey('北京新闻综合'), nameKey('上海新闻综合'));
  assert.equal(nameKey('上海新闻综合'), '上海综合');
});

test('nameKey 归一中英台名与央视中文别名', () => {
  assert.equal(nameKey('Hunan TV'), nameKey('湖南卫视'));
  assert.equal(nameKey('Zhejiang Satellite TV'), nameKey('浙江卫视'));
  assert.equal(nameKey('四川康巴卫视'), nameKey('康巴卫视'));
  assert.equal(nameKey('央视综合'), nameKey('CCTV-1'));
  assert.equal(nameKey('央视国际'), nameKey('CCTV-4'));
  assert.equal(nameKey('央视赛事'), nameKey('CCTV-5+'));
  assert.equal(nameKey('CCTV-Billiards'), nameKey('央视台球'));
});

test('同名频道多线路合并为一张卡片', () => {
  const channels = mergeLiveChannels([
    { name: '湖南卫视', group: '卫视', url: url('hn1'), source: '源A' },
    { name: '湖南卫视', group: '卫视', url: url('hn2'), source: '源B' },
    { name: '湖南卫视', group: '卫视', url: url('hn3'), source: '源C' },
  ]);
  assert.equal(channels.length, 1);
  assert.deepEqual(channels[0].lines.map((line) => line.url), [url('hn1'), url('hn2'), url('hn3')]);
});

test('中英别名按线路集合合并，代表台名优先正式中文名', () => {
  const channels = mergeLiveChannels([
    { name: 'Hunan TV', group: '卫视', url: url('hn') },
    { name: '央视综合', group: '央视', url: url('cctv1a') },
    { name: 'CCTV-1', group: '央视', url: url('cctv1b') },
    { name: '湖南卫视', group: '卫视', url: url('hn') },
  ]);
  const hunan = channels.filter((channel) => nameKey(channel.name) === '湖南卫视');
  assert.equal(hunan.length, 1);
  assert.equal(hunan[0].name, '湖南卫视');
  assert.equal(hunan[0].group, '卫视');
  const cctv1 = channels.filter((channel) => channel.name === '央视综合' || channel.name === 'CCTV-1');
  assert.equal(cctv1.length, 1);
  assert.deepEqual(cctv1[0].lines.map((line) => line.url), [url('cctv1a'), url('cctv1b')]);
});

test('名称不同但线路集合相同的台合并，线路取并集并封顶 5 条', () => {
  const channels = mergeLiveChannels([
    { name: '钱江都市', group: '地方', url: url('q1') },
    { name: '钱江都市', group: '地方', url: url('q2') },
    { name: '浙江钱江', group: '地方', url: url('q1') },
    { name: '浙江钱江', group: '地方', url: url('q2') },
    { name: '浙江钱江', group: '地方', url: url('q3') },
  ]);
  assert.equal(channels.length, 1);
  assert.ok(channels[0].lines.length <= 5);
  assert.deepEqual(new Set(channels[0].lines.map((line) => line.url)), new Set([url('q1'), url('q2'), url('q3')]));
});

test('只共享一条线路的不同频道不会误合并（线路重叠率不足）', () => {
  const channels = mergeLiveChannels([
    { name: '襄阳综合', group: '地方', url: url('xy1') },
    { name: '襄阳综合', group: '地方', url: url('xy2') },
    { name: '襄阳综合', group: '地方', url: url('xy3') },
    { name: '十堰综合', group: '地方', url: url('xy1') },
  ]);
  assert.equal(channels.length, 2);
  const shiyan = channels.find((channel) => channel.name === '十堰综合');
  assert.equal(shiyan.lines.length, 1);
});

test('错标线路不能把不同频道串成一簇（完全连接约束）', () => {
  const channels = mergeLiveChannels([
    { name: '甲综合', group: '地方', url: url('a1') },
    { name: '甲综合', group: '地方', url: url('a2') },
    { name: '乙综合', group: '地方', url: url('a1') },
    { name: '乙综合', group: '地方', url: url('a2') },
    { name: '乙综合', group: '地方', url: url('a3') },
    { name: '丙综合', group: '地方', url: url('a2') },
    { name: '丙综合', group: '地方', url: url('a3') },
    { name: '丙综合', group: '地方', url: url('a4') },
  ]);
  // 甲乙相似度 2/3，乙丙 2/4，甲丙 1/3：甲乙可并，丙必须独立。
  assert.equal(channels.length, 2);
  assert.ok(channels.some((channel) => channel.name === '丙综合'));
});

test('日期/时间占位台名作为垃圾条目丢弃', () => {
  const channels = mergeLiveChannels([
    { name: '2026-08-27 14:06:22', group: '其他', url: url('junk') },
    { name: 'CCTV-1', group: '央视', url: url('cctv1') },
  ]);
  assert.deepEqual(channels.map((channel) => channel.name), ['CCTV-1']);
});
