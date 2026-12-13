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

test('切台清空上一频道的探测结论，新频道线路先回到检测中', () => {
  // 渲染线路按钮之前先清空结论：否则新频道会挂着上个频道的「可用/失效」标签，
  // 失败回写也会拿旧结论把新频道误判成全部线路不可用而误换台。
  assert.match(app, /function selectLiveChannel[\s\S]{0,700}liveState\.probeResults = \{\}[\s\S]{0,300}liveState\.current = channel;/);
  // 起播时立刻刷新标记，结果没出来前显示「检测中」而不是空白或旧结论。
  assert.match(app, /liveState\.probeStart = Date\.now\(\);[\s\S]{0,200}applyLineHealthMarks\(\);/);
});

test('待确认线路有复探上限：达到上限显示检测失败并提供手动重试，不再无限转圈', () => {
  assert.match(app, /LIVE_MAX_UNKNOWN/);
  assert.match(app, /probeStrikes/);
  // 复探只捞未超上限的 unknown 线路，连续失败到上限后停止自动复探
  assert.match(app, /liveState\.probeStrikes\[i\] \|\| 0\) < LIVE_MAX_UNKNOWN/);
  assert.match(app, /'检测失败'/);
  assert.match(app, /function retryLiveProbe\(/);
  assert.match(app, /live-line-retry/);
  // 检测失败不是判死：重试只清单条线路结论，不写 dead、不换台
  assert.match(app, /retryLiveProbe[\s\S]{0,900}delete liveState\.probeResults\[i\]/);
  // 切频道/起播都要清零连续失败计数，避免新频道继承旧的失败态
  assert.match(app, /function selectLiveChannel[\s\S]{0,800}liveState\.probeStrikes = \{\}/);
  assert.match(styles, /\.live-line-retry/);
});

test('频道列表刷新不重选当前频道，也不会擅自切到别的节目', () => {
  // 列表重绘后若重新 selectLiveChannel，会重置探测状态并重新起播——
  // 用户看到的现象就是「线路检测结果还没出来，节目又换了一次」。
  assert.doesNotMatch(app, /if \(current\) selectLiveChannel\(current\);/);
  assert.match(app, /else if \(!liveState\.current && liveState\.channels\[0\]\)/);
  assert.match(app, /当前频道不在本页[\s\S]{0,120}不擅自切台/);
  // 重新进入直播页要清掉旧选择，否则列表加载后不会自动起播。
  assert.match(app, /function renderLive\(\)[\s\S]{0,300}liveState\.current = null;/);
});

test('直播链路 401 统一弹授权：探活/播放器遇 401 清会话并弹登录，不再静默待确认', () => {
  assert.match(app, /function noteLiveUnauthorized\(/);
  assert.match(app, /noteLiveUnauthorized\(\)[\s\S]{0,400}openAuthModal\('login', wasAuthed/);
  // 探活 401：提示授权，仍记 unknown（不是线路故障）
  assert.match(app, /res\.status === 401\) noteLiveUnauthorized\(\)/);
  // 播放器 fatal 401：停止播放并提示，不再逐线重试
  assert.match(app, /data\.response && data\.response\.code === 401[\s\S]{0,150}noteLiveUnauthorized/);
  // 会话过期后不再自动换台空转、反复重建登录表单
  assert.match(app, /function switchToNextLiveChannel[\s\S]{0,200}!auth/);
  assert.match(app, /探测期间发现会话过期/);
});

test('授权三态提示：未登录=暂未登陆账号，登录但失效=账号未授权，授权有效正常播放', () => {
  // wasAuthed 必须在清 auth 之前取，否则「账号未授权」会被错报成「暂未登陆账号」
  assert.match(app, /const wasAuthed = Boolean\(auth\);/);
  assert.match(app, /wasAuthed \? '账号未授权' : '暂未登陆账号'/);
  assert.match(app, /openAuthModal\(mode = 'login', notice = ''\)/);
  // 点播剧集点击也有授权闸门：未登录弹授权，已登录直接进站内播放器
  assert.match(app, /if \(!auth\) \{ openAuthModal\('login', '暂未登陆账号'\); return; \}[\s\S]{0,80}openVodPlayer\(d, si, ei\)/);
  // 浏览器导航被跳回 /?error=auth 时按三态弹窗
  assert.match(app, /bootParams\.get\('error'\) === 'auth'/);
  assert.match(app, /account \? '账号未授权' : '暂未登陆账号'/);
});

test('后台 B 层选源按环境能力禁用按钮，不再只弹「环境变量未配置」', () => {
  const admin = fs.readFileSync(new URL('./public/admin.js', import.meta.url), 'utf8');
  const server = fs.readFileSync(new URL('./server.mjs', import.meta.url), 'utf8');
  assert.match(server, /pick: \{[\s\S]{0,160}github: Boolean\(ENV\.GITHUB_TOKEN \|\| ENV\.GITHUB_PAT\)/);
  assert.match(server, /local: !isWorkers && !ENV\.VERCEL/);
  assert.match(admin, /livePickGithub[\s\S]{0,600}disabled = true/);
  assert.match(admin, /livePickLocal[\s\S]{0,600}disabled = true/);
  assert.match(admin, /livePickHint/);
});

test('调用 GitHub API 必须带 User-Agent 头，否则被 GitHub 直接 403', () => {
  const server = fs.readFileSync(new URL('./server.mjs', import.meta.url), 'utf8');
  // Workers 的 fetch 不自动补 User-Agent，GitHub REST API 缺这个头一律 403
  assert.match(server, /'User-Agent': UA/);
  assert.match(server, /X-GitHub-Api-Version/);
  assert.match(server, /GitHub API 异常：\$\{resp\.status\}/);
});
