import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const index = fs.readFileSync(new URL('./public/index.html', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('./public/app.js', import.meta.url), 'utf8');
const styles = fs.readFileSync(new URL('./public/styles.css', import.meta.url), 'utf8');

test('前台导航包含直播入口并接入直播视图', () => {
  assert.match(index, /data-view="live"/);
  assert.match(app, /function renderLive\(\)/);
  assert.match(app, /v === 'live'/);
});

test('直播页接入分组频道接口与 HLS 多线路播放器', () => {
  assert.match(app, /\/api\/live\/groups/);
  assert.match(app, /\/api\/live\/channels/);
  assert.match(app, /new window\.Hls\(/);
  assert.match(app, /loadLiveLine/);
  assert.match(styles, /\.live-layout/);
  assert.match(styles, /\.live-channel/);
});

test('频道首次播放时自动选择首条 HTTPS 线路，避免 HTTPS 页面触发 HTTP 混合内容失败', () => {
  assert.match(app, /preferredLiveLine|pickPreferredLine|findIndex.*https|lines\.findIndex/);
});

test('播放前按 CODECS 预检，H.265 等不可解码线路自动切换而不是只出声', () => {
  assert.match(app, /function videoCodecSupported/);
  assert.match(app, /MediaSource\.isTypeSupported/);
  assert.match(app, /function levelVideoCodec/);
  assert.match(app, /Hls\.Events\.MANIFEST_PARSED[\s\S]{0,600}levelVideoCodec/);
  assert.match(app, /function watchLiveFrames/);
  assert.match(app, /只有声音没有画面/);
});

test('直播错误分级恢复：网络错误重连、媒体错误 recover、卡顿跳直播边缘', () => {
  assert.match(app, /Hls\.ErrorTypes\.NETWORK_ERROR/);
  assert.match(app, /hls\.startLoad\(\)/);
  assert.match(app, /recoverMediaError/);
  assert.match(app, /onwaiting = |onstalled = /);
  assert.match(app, /seekable\.end/);
  assert.match(app, /capLevelToPlayerSize: true/);
});

test('线路健康分：成功加分、失败扣分并参与候选排序', () => {
  assert.match(app, /qy-live-health/);
  assert.match(app, /function noteLiveHealth/);
  assert.match(app, /noteLiveHealth\(failed && failed\.url, false\)/);
  assert.match(app, /noteLiveHealth\(line\.url, true\)/);
  assert.match(app, /liveLineScore\(lines\[b\]\.url\) - liveLineScore\(lines\[a\]\.url\)/);
});

test('频道搜索输入防抖，避免逐字请求', () => {
  assert.match(app, /setTimeout\(runLiveSearch, 300\)/);
});

test('首页海报懒加载：离屏不请求、首屏优先、进场淡入', () => {
  assert.match(app, /IntersectionObserver/);
  assert.match(app, /rootMargin: '300px 0px'/);
  assert.match(app, /loading: 'lazy'/);
  assert.match(app, /decoding: 'async'/);
  assert.match(app, /fetchpriority: index < 8 \? 'high' : 'low'/);
  assert.match(app, /img\.dataset\.src = pic/);
  assert.match(app, /posterLazy\.observe\(img\)/);
  assert.match(styles, /\.poster-img/);
  assert.match(styles, /\.poster-img\.ready \{ opacity: 1; \}/);
});

test('首页后台缓存预热：空闲预取下一页列表与下方两屏海报', () => {
  assert.match(app, /const listPrefetch = new Map/);
  assert.match(app, /function homeListUrl/);
  assert.match(app, /function prefetchNextList/);
  assert.match(app, /function warmPosters/);
  assert.match(app, /listPrefetch\.get\(url\) \|\| await api\(url\)/);
  assert.match(app, /requestIdleCallback/);
});

test('探活三态：代理不可达记 unknown 不判死，仅全部明确判死才标失效', () => {
  assert.match(app, /'alive' \| 'dead' \| 'unknown'|return 'unknown'/);
  assert.match(app, /probes\.includes\('alive'\)/);
  assert.match(app, /every\(\(p\) => p === 'dead'\)/);
  assert.match(app, /st === 'alive'/);
  // unknown 不写健康分：成功/失败分只在 alive/dead 分支记录
  assert.match(app, /if \(st === 'alive'\) noteLiveHealth/);
  assert.match(app, /else if \(st === 'dead'\) noteLiveHealth/);
});
