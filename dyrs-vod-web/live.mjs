import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Workers 打包后 import.meta.url 可能为空，这里给出可用的兜底目录。
const __dirname = path.dirname(fileURLToPath(import.meta.url || 'file:///bundle/live.mjs'));

export const LIVE_GROUP_NAMES = ['央视', '卫视', '地方', '体育', '影视', '少儿', '港澳台', '国际', '其他'];

// 国际、其他两个大组体量大且内容混杂，再切一层子分类，查询与展示都按子分类过滤。
// 体育/少儿等频道已被基础分类器归到对应大组，国际组只保留境外频道才有的细分口径。
export const LIVE_GROUP_SUBGROUPS = {
  国际: ['国际新闻', '国际影视', '国际音乐', '国际科教', '国际生活'],
  其他: ['市县', '专业', '游戏'],
};
export const LIVE_SUBGROUP_NAMES = [...new Set(Object.values(LIVE_GROUP_SUBGROUPS).flat())];
export const LIVE_ALL_GROUP_NAMES = [...LIVE_GROUP_NAMES, ...LIVE_SUBGROUP_NAMES];

// ---- 频道排序：分组顺序 → 健康状态（正常 > 未知 > 异常）→ 国内用户收视习惯 ----
// 卫视热度表：主流卫视在前，地方/少数民族语卫视在后；未列出的卫视按名称排在之后。
export const LIVE_WEISHI_POPULARITY = [
  '湖南卫视', '浙江卫视', '江苏卫视', '东方卫视', '北京卫视', '深圳卫视', '广东卫视', '安徽卫视',
  '山东卫视', '天津卫视', '重庆卫视', '四川卫视', '湖北卫视', '河南卫视', '江西卫视', '河北卫视',
  '东南卫视', '辽宁卫视', '黑龙江卫视', '吉林卫视', '陕西卫视', '山西卫视', '云南卫视', '贵州卫视',
  '广西卫视', '甘肃卫视', '内蒙古卫视', '宁夏卫视', '青海卫视', '西藏卫视', '新疆卫视', '海南卫视',
  '厦门卫视', '三沙卫视', '兵团卫视', '康巴卫视', '安多卫视', '延边卫视', '大湾区卫视', '人间卫视',
  '山东教育卫视',
];
// 地方台省份热度表：经济发达/人口大省在前，偏远省份在后。
export const LIVE_PROVINCE_POPULARITY = [
  '北京', '上海', '广东', '江苏', '浙江', '湖南', '山东', '安徽', '天津', '重庆',
  '福建', '河南', '湖北', '四川', '辽宁', '陕西', '江西', '广西', '云南', '黑龙江',
  '河北', '山西', '吉林', '贵州', '海南', '甘肃', '内蒙古', '新疆', '宁夏', '青海', '西藏',
];
// 英文源常用拼音/英文台名，映射回中文卫视名，避免「湖南卫视」和「Hunan TV」各占一张卡片。
// 只做整名精确匹配，像 "Shandong TV Sports Channel" 这类独立频道不会被吞并。
const LIVE_WEISHI_EN_ALIASES = new Map([
  ['Hunan TV', '湖南卫视'],
  ['Zhejiang Satellite TV', '浙江卫视'],
  ['Jiangsu Satellite TV', '江苏卫视'],
  ['Guangdong Satellite TV', '广东卫视'],
  ['Shandong TV', '山东卫视'],
  ['Tianjin TV', '天津卫视'],
  ['Sichuan Satellite TV', '四川卫视'],
  ['Jiangxi TV', '江西卫视'],
  ['Liaoning TV', '辽宁卫视'],
  ['Yunnan Satellite TV', '云南卫视'],
  ['Ningxia Satellite Channel', '宁夏卫视'],
  ['Qinghai TV', '青海卫视'],
  ['Xizang TV', '西藏卫视'],
  ['Xizang TV Tibetan', '西藏卫视'],
  ['Bingtuan Satellite TV', '兵团卫视'],
  ['Kangba TV', '康巴卫视'],
  ['Ando TV', '安多卫视'],
  ['Fujian Straits TV', '福建海峡卫视'],
  ['Jiangsu Public & News Channel', '江苏公共新闻'],
  ['Jiangsu Educational Channel', '江苏教育'],
  ['Jiangsu Sports & Leisure Channel', '江苏体育'],
  ['Guangzhou TV', '广州综合'],
  ['Yanbian Satellite TV', '延边卫视'],
  ['CCTV-Billiards', '央视台球'],
].map(([alias, name]) => [alias.toLowerCase().replace(/[^a-z0-9]+/g, ''), name]));
// 地方台常带省份前缀：「江苏南京新闻综合」和「南京新闻综合」是同一台。
// 只剥省份，且剩余部分不能是「新闻/综合/公共…」这类泛词，避免北京/上海新闻综合撞名。
const GENERIC_CHANNEL_TERM_RE = /^(?:新闻|综合|公共|生活|都市|经济|财经|影视|电影|电视剧|体育|教育|科教|文体|民生|农业|农村|少儿|纪录|国际|音乐|戏曲|综艺|娱乐|社会|法制|法治|资讯|交通|旅游|购物|党建|政务|地方|中国|中华|全国)/;
// 「央视综合」这类中文台名与 CCTV-N 是同一频道；顺序重要：长者优先。
const CCTV_CN_ALIASES = [
  ['体育赛事', 'cctv5+'], ['赛事', 'cctv5+'], ['中文国际', 'cctv4'], ['农业农村', 'cctv17'],
  ['社会与法', 'cctv12'], ['奥林匹克', 'cctv16'], ['综合', 'cctv1'], ['财经', 'cctv2'],
  ['综艺', 'cctv3'], ['体育', 'cctv5'], ['电影', 'cctv6'], ['军事', 'cctv7'], ['农业', 'cctv17'],
  ['电视剧', 'cctv8'], ['纪录', 'cctv9'], ['科教', 'cctv10'], ['戏曲', 'cctv11'], ['社会', 'cctv12'],
  ['新闻', 'cctv13'], ['少儿', 'cctv14'], ['音乐', 'cctv15'], ['奥运', 'cctv16'], ['国际', 'cctv4'],
];
const LIVE_GROUP_ORDER = new Map(LIVE_GROUP_NAMES.map((name, index) => [name, index]));
const WEISHI_POPULARITY_RANK = new Map(LIVE_WEISHI_POPULARITY.map((name, index) => [nameKey(name), index]));
// 央视中文台名 → 频道号（nameKey 只识别 CCTV/CETV 字母数字写法）。
const CCTV_CN_NUMBER = [
  ['综合', 1], ['财经', 2], ['综艺', 3], ['中文国际', 4], ['体育赛事', 5], ['体育', 5],
  ['电影', 6], ['军事', 7], ['农业农村', 17], ['农业', 7], ['电视剧', 8], ['纪录', 9],
  ['科教', 10], ['戏曲', 11], ['社会与法', 12], ['新闻', 13], ['少儿', 14], ['音乐', 15], ['奥林匹克', 16],
];

function cctvRank(name) {
  const key = nameKey(name);
  const matched = key.match(/^(cctv|cetv)(\d{1,2})(\+)?$/);
  if (matched) return [matched[1] === 'cctv' ? 0 : 1, Number(matched[2]) || 0, matched[3] ? 1 : 0];
  const text = String(name || '');
  for (const [word, number] of CCTV_CN_NUMBER) {
    if (text.includes(word)) return [0, number, 0];
  }
  return [2, 99, 0];
}

// 组内热度排序键：数字越小越靠前。央视按频道号，卫视按热度表，地方按省份 + 台的重要程度。
export function livePopularityRank(channel) {
  const name = String((channel && channel.name) || '');
  const group = String((channel && channel.group) || '');
  if (group === '央视') return cctvRank(name);
  if (group === '卫视') {
    const index = WEISHI_POPULARITY_RANK.get(nameKey(name));
    return [index == null ? 99 : index, 0, 0];
  }
  if (group === '地方') {
    let province = 99;
    for (let i = 0; i < LIVE_PROVINCE_POPULARITY.length; i += 1) {
      if (name.includes(LIVE_PROVINCE_POPULARITY[i])) { province = i; break; }
    }
    const importance = name.includes('新闻综合') ? 0 : name.includes('综合') ? 1 : name.includes('都市') ? 2 : 3;
    return [province, importance, 0];
  }
  return [0, 0, 0];
}

// 健康状态：0 正常（实测至少一条线路可播），1 未知（未探测），2 异常（实测全部线路不可播）。
function liveHealthTier(channel) {
  if (!channel) return 1;
  if (channel.healthAlive === true) return 0;
  if (channel.healthAlive === false) return 2;
  return 1;
}

export function compareLiveChannels(a, b) {
  const groupA = LIVE_GROUP_ORDER.get(a && a.group) ?? 99;
  const groupB = LIVE_GROUP_ORDER.get(b && b.group) ?? 99;
  if (groupA !== groupB) return groupA - groupB;
  const tierDiff = liveHealthTier(a) - liveHealthTier(b);
  if (tierDiff) return tierDiff;
  const rankA = livePopularityRank(a);
  const rankB = livePopularityRank(b);
  for (let i = 0; i < Math.max(rankA.length, rankB.length); i += 1) {
    const diff = (rankA[i] || 0) - (rankB[i] || 0);
    if (diff) return diff;
  }
  return String((a && a.name) || '').localeCompare(String((b && b.name) || ''), 'zh-CN', { numeric: true, sensitivity: 'base' });
}

// 把 tools/probe-live-health.mjs 的实测结果套到频道快照上：
// 同台线路按可播程度重排（可播 > 未知 > 不可播），整台异常则标记 healthAlive=false，
// 最终按「分组 → 健康 → 热度」重排，保证正常台在前、异常台在最后。
export function applyLiveHealth(channels, health) {
  const list = Array.isArray(channels) ? channels : [];
  const table = health && health.channels;
  if (!table || !Object.keys(table).length) return list;
  const result = list.map((channel) => {
    const entry = table[nameKey(channel && channel.name)];
    if (!entry) return channel;
    const lineStatus = entry.lines || {};
    const rankOfLine = (line) => {
      const status = lineStatus[line && line.url];
      if (status === true) return 0;
      if (status === false) return 2;
      return 1;
    };
    const lines = (channel.lines || []).slice().sort((a, b) => rankOfLine(a) - rankOfLine(b));
    return {
      ...channel,
      lines,
      healthAlive: typeof entry.alive === 'boolean' ? entry.alive : undefined,
    };
  });
  return result.sort(compareLiveChannels);
}

// 静态精选清单（mini-live.m3u）重排：保留原始 EXTINF 属性（tvg-id/tvg-logo），
// 只调整条目顺序 —— 分组 → 健康 → 国内热度，异常台与失效线路自动落到最后。
export function sortLiveM3UText(text, health) {
  const raw = String(text || '').replace(/^\uFEFF/, '');
  const lines = raw.split(/\r?\n/);
  if (!lines.length || !lines[0].trim().startsWith('#EXTM3U')) return text;
  const header = lines[0].trim();
  const entries = [];
  let current = null;
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF')) {
      if (current && current.url) entries.push(current);
      current = { extinf: line, extra: [], url: '' };
      continue;
    }
    if (!current) continue;
    if (line.startsWith('#')) { current.extra.push(line); continue; }
    if (!current.url) current.url = line;
  }
  if (current && current.url) entries.push(current);
  if (!entries.length) return text;
  const table = (health && health.channels) || {};
  const decorated = entries.map((entry) => {
    const name = (entry.extinf.split(',').pop() || '').trim();
    const groupAttr = /group-title="([^"]*)"/.exec(entry.extinf);
    const group = classifyLiveGroup(name, groupAttr ? groupAttr[1] : '');
    const channel = { name, group };
    const item = table[nameKey(name)];
    let status = 1;
    if (item) {
      const lineOk = (item.lines || {})[entry.url];
      if (lineOk === true) status = 0;
      else if (lineOk === false) status = 2;
      else if (item.alive === true) status = 0;
      else if (item.alive === false) status = 2;
    }
    return { entry, channel, status, rank: livePopularityRank(channel) };
  });
  decorated.sort((a, b) => {
    const groupA = LIVE_GROUP_ORDER.get(a.channel.group) ?? 99;
    const groupB = LIVE_GROUP_ORDER.get(b.channel.group) ?? 99;
    if (groupA !== groupB) return groupA - groupB;
    if (a.status !== b.status) return a.status - b.status;
    for (let i = 0; i < Math.max(a.rank.length, b.rank.length); i += 1) {
      const diff = (a.rank[i] || 0) - (b.rank[i] || 0);
      if (diff) return diff;
    }
    return String(a.channel.name).localeCompare(String(b.channel.name), 'zh-CN', { numeric: true, sensitivity: 'base' });
  });
  // 同台还有可播线路时，直接丢掉已实测失效的冗余线路；整台都异常的保留在最后。
  const aliveChannels = new Set();
  for (const item of decorated) {
    if (item.status === 0) aliveChannels.add(nameKey(item.channel.name));
  }
  const output = [header];
  for (const item of decorated) {
    if (item.status === 2 && aliveChannels.has(nameKey(item.channel.name))) continue;
    output.push(item.entry.extinf, ...item.entry.extra, item.entry.url);
  }
  return `${output.join('\n')}\n`;
}
export const LIVE_EPG_URL = 'http://epg.51zmt.top:8000/e.xml';
// 源顺序 = 线路优先级。前面的源先合并 → 频道的 lines[0] 来自可达率最高的源。
// 分片探针自动淘汰假活源（运营商鉴权过期等），此处只列清单源，探针会兜底筛。
// cn（epg.pw）、myIPTV 已移除：死链比例过高，收益低于采集耗时，需要时可在 LIVE_SOURCES 显式加回。
export const DEFAULT_LIVE_SOURCES = [
  // === 国内台主力 ===
  { name: 'fmml_itv',   url: 'https://m3u.ibert.me/fmml_itv.m3u' },
  { name: 'o_s_cn',     url: 'https://m3u.ibert.me/o_s_cn.m3u' },
  // vbskycn 直连 GitHub（不走 gh-proxy）：317 条，地方频道 177 条实测抽样全活，是地方台主力
  { name: 'vbskycn',    url: 'https://raw.githubusercontent.com/vbskycn/iptv/master/tv/iptv4.m3u' },
  // yonsm 公网精选：217 条全 IPv4、标准中文名，经播放链路抽样 6/8 可达，补央视/卫视
  { name: 'yonsm-gwjx', url: 'https://yonsm.github.io/IPTV/online/gwjx.m3u8' },
  // Guovin/iptv-api 每日自动测速产物（gd 分支）：1600+ 条，地方台覆盖最强；
  // 海外播放链路抽样约 23% 可达，命中线路延迟普遍 <700ms，死线由前端探活/健康分自动沉底
  { name: 'guovin-gd',  url: 'https://raw.githubusercontent.com/Guovin/iptv-api/gd/output/result.m3u' },
  // === iptv-org 分类精选（公网 CDN，可达率 40-80%，少儿/体育/电影/综艺/音乐/教育/纪录片） ===
  { name: 'iptv-org-kids',       url: 'https://iptv-org.github.io/iptv/categories/kids.m3u' },
  { name: 'iptv-org-sports',     url: 'https://iptv-org.github.io/iptv/categories/sports.m3u' },
  { name: 'iptv-org-entertain',  url: 'https://iptv-org.github.io/iptv/categories/entertainment.m3u' },
  { name: 'iptv-org-music',      url: 'https://iptv-org.github.io/iptv/categories/music.m3u' },
  { name: 'iptv-org-movies',     url: 'https://iptv-org.github.io/iptv/categories/movies.m3u' },
  { name: 'iptv-org-education',  url: 'https://iptv-org.github.io/iptv/categories/education.m3u' },
  { name: 'iptv-org-documentary', url: 'https://iptv-org.github.io/iptv/categories/documentary.m3u' },
  { name: 'iptv-org-cn',         url: 'https://iptv-org.github.io/iptv/countries/cn.m3u' },
  // === 全量兜底 ===
  // iptv-org-all 已移除：国际台占总量 75%，是每日采集耗时大头；上方 7 个分类精选已覆盖主要需求。
  { name: 'ZBDS',         url: 'https://live.zbds.top/tv/iptv4.m3u' },
];

// 已知完全不可用的源：vbskycn（gh-proxy.com 长期 403）、以及其它历史上连续挂掉的源。
// 这些在 DEFAULT_LIVE_SOURCES 中直接移除，用户显式设置 LIVE_SOURCES 可以覆盖。
export const DISABLED_LIVE_SOURCES = [
  { name: 'iptv-org-all', url: 'https://iptv-org.github.io/iptv/index.m3u', reason: '2026-12 移除：国际全量 1.1 万条占采集耗时大头，分类精选（kids/sports/movies 等 7 类 + cn）已覆盖；需要时可在 LIVE_SOURCES 显式加回' },
  { name: 'vbskycn-ghproxy', url: 'https://gh-proxy.com/raw.githubusercontent.com/vbskycn/iptv/refs/heads/master/tv/iptv4.m3u', reason: 'gh-proxy.com 镜像持续 403；已改用 raw.githubusercontent.com 直连（见 vbskycn 默认源）' },
  { name: 'fmml_index', url: 'https://m3u.ibert.me/fmml_index.m3u', reason: '0/40 可达率，host 58.248.112.205 全死' },
  { name: 'ycl_iptv', url: 'https://m3u.ibert.me/ycl_iptv.m3u', reason: '全是 RTSP/UDP 组播，公网不可用' },
  { name: 'fmml_ipv6', url: 'https://m3u.ibert.me/fmml_ipv6.m3u', reason: '清单内全是 IPv6 分片地址，Vercel/Cloudflare IPv4-only 生产环境不可达（ENETUNREACH）' },
  { name: 'cn', url: 'https://m3u.ibert.me/cn.m3u', reason: '死链比例过高（stream1.freetv.fun 多次全死），采集耗时大于收益' },
  { name: 'myIPTV', url: 'https://raw.githubusercontent.com/suxuang/myIPTV/main/ipv4.m3u', reason: '1201 条中大量死链，收益低于采集耗时' },
  { name: 'YueChan-Live', url: 'https://raw.githubusercontent.com/YueChan/Live/main/IPTV.m3u', reason: '2026-11 经播放链路抽样 0/12 可达（96 条央视/卫视全死）' },
  { name: 'YanG-Gather', url: 'https://raw.githubusercontent.com/YanG-1989/m3u/main/Gather.m3u', reason: '2026-11 抽样 0/12 可达，且内容以咪咕移动/游戏直播/影视轮播为主，非标电视频道' },
  { name: 'Kimentanm-aptv', url: 'https://raw.githubusercontent.com/Kimentanm/aptv/master/m3u/iptv.m3u', reason: '2026-11 抽样仅 1/12 可达，且 120 条中 44 条是历年春晚点播，非直播' },
  { name: 'yonsm-dsjx', url: 'https://yonsm.github.io/IPTV/online/dsjx.m3u8', reason: '2026-11 经播放链路抽样 0/8 可达' },
  { name: 'yonsm-zbdq', url: 'https://yonsm.github.io/IPTV/online/zbdq.m3u8', reason: '2026-11 经播放链路抽样 0/8 可达' },
];

// 可选本地 assets/ 兜底：用户可在 dyrs-vod-web/assets/ 或 public/assets/ 放置 .m3u 文件，
// 当远端源全部不可用时仍有基础频道。优先级低于远端，远端同名频道不会被本地覆盖。
async function readLocalLiveSources() {
  // Workers 没有文件系统：本地清单由 server.mjs 注入的 loadLocalSources 从 Assets 读取。
  if (typeof globalThis.__CF_ENV__ !== 'undefined') return [];
  let fs;
  try { fs = (await import('node:fs')).default; } catch { return []; }
  const candidates = [
    path.join(__dirname, 'assets'),
    path.join(__dirname, '..', 'assets'),
    path.join(__dirname, 'public', 'assets'),
  ];
  const sources = [];
  const seen = new Set();
  for (const dir of candidates) {
    if (!fs.existsSync(dir)) continue;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const file of entries) {
      if (!file.isFile() || !/\.m3u$/i.test(file.name)) continue;
      const fullPath = path.join(dir, file.name);
      if (seen.has(fullPath)) continue;
      seen.add(fullPath);
      let text;
      try { text = fs.readFileSync(fullPath, 'utf8'); } catch { continue; }
      if (!text || !text.replace(/^\uFEFF/, '').trimStart().startsWith('#EXTM3U')) continue;
      sources.push({ name: `本地-${path.basename(file.name, path.extname(file.name))}`, text, always: /-live\.m3u$/i.test(file.name) });
    }
  }
  return sources;
}

export { readLocalLiveSources };

function cleanName(value) {
  return String(value || '')
    .normalize('NFKC')
    .replace(/^\s*[\[【][^\]】]*[\]】]\s*/, '')          // 去掉 [BD]、[高清] 这类前导标记
    .replace(/\s*[\[【(（][^\]】)）]*[\]】)）]\s*$/g, '') // 去掉所有 (720p)、[Not 24/7] 类后缀
    .replace(/\s+(?:50|60)\s*fps\b/gi, '')               // 独立后缀 " 50 FPS" / " 60 FPS"（先删，避免频道号被一起吞）
    .replace(/\s*hevc\b/gi, '')                           // HEVC
    .replace(/\s*plus\b/gi, '+')                          // 统一 Plus → +
    .replace(/\s+/g, ' ')
    .trim();
}

// 规范化频道名 → canonical key，用于跨源合并同名台。
// 核心是把不同源的写法（"CCTV 1"、"CCTV-1"、"cctv1"、"CCTV-1综合"）都映射到同一个 key。
export function nameKey(value) {
  const raw = cleanName(value).toLowerCase();
  // CCTV/CETV 数字台：先去掉中文后缀（"综合"/"新闻"/"中文国际" 等），再统一取字母+数字
  // "cctv-1综合" → strip 中文 → "cctv-1" → 提取 → "cctv1"
  // "cctv 1" → 提取 → "cctv1"
  // "cctv5 plus" → 提取 → "cctv5+"
  const stripped = raw.replace(/[\u4e00-\u9fa5]+/g, '').trim(); // 先去掉所有中文
  const cctvMatch = stripped.match(/(cctv|cetv)\s*[-]?\s*(\d+)\s*(?:\+|plus)?/);
  if (cctvMatch) {
    const plus = /\+|plus/i.test(raw) ? '+' : '';
    return `${cctvMatch[1]}${cctvMatch[2]}${plus}`; // cctv1 / cetv3 / cctv5+
  }
  // 中文台名「央视综合」「央视国际」→ 与 CCTV-N 同一 key。
  if (/^央视|^中央/.test(raw)) {
    for (const [word, key] of CCTV_CN_ALIASES) if (raw.includes(word)) return key;
  }
  // CGTN / BTV 北京台（无数字或有特殊词）
  if (/^cgtn/.test(raw)) return 'cgtn';
  if (/^btv\b|brtv|北京卫视/.test(raw)) return '北京卫视';
  // 卫视名：提取 "XX卫视" 核心（允许中间有 "BRTV"/"dragon tv" 这类杂质）
  const weishiMatch = raw.match(/([\u4e00-\u9fa5]{2,8}卫视)/);
  if (weishiMatch) {
    // 「四川康巴卫视」/「康巴卫视」归一，避免同一台上游带省份前缀时拆成两张卡。
    for (const known of LIVE_WEISHI_POPULARITY) {
      if (known !== weishiMatch[1] && weishiMatch[1].endsWith(known) && weishiMatch[1].length - known.length <= 4) return known;
    }
    return weishiMatch[1];
  }
  // 东方卫视 / Dragon TV 特例
  if (/东方卫视|dragon\s*tv/i.test(raw)) return '东方卫视';
  // 英文台名别名（Hunan TV → 湖南卫视）
  const englishKey = raw.replace(/[^a-z0-9]+/g, '');
  const englishAlias = LIVE_WEISHI_EN_ALIASES.get(englishKey);
  if (englishAlias) return englishAlias;
  // 通用：去空格去标点 → 纯文本 key；再剥掉画质/频道后缀，
  // 让「浙江钱江」「浙江钱江频道」「浙江钱江高清」落到同一个 key。
  let generic = raw.replace(/[\s\-_–—·•.,!?()（）\[\]【】]+/g, '');
  for (let i = 0; i < 4; i += 1) {
    const next = generic
      .replace(/(?:超高清|高清|标清|超清|蓝光|4k|8k|2k|uhd|fhd|hdr|hd|sd)$/i, '')
      .replace(/(?:频道|channel)$/i, '');
    if (next === generic || next.length < 2) break;
    generic = next;
  }
  generic = generic.replace(/\d+p?$/, '');
  // 「XX新闻综合」与「XX综合」是同一台（地方台综合频道），归一到同一 key。
  generic = generic.replace(/新闻(?=综合$)/, '');
  const province = LIVE_PROVINCE_POPULARITY.find((name) => generic.startsWith(name) && generic.length - name.length >= 3);
  if (province && !GENERIC_CHANNEL_TERM_RE.test(generic.slice(province.length))) {
    generic = generic.slice(province.length);
  }
  return generic;
}

// 英文台名有中文别名时，展示中文台名（Hunan TV → 湖南卫视）。
function canonicalDisplayName(value) {
  const name = String(value || '');
  return LIVE_WEISHI_EN_ALIASES.get(name.toLowerCase().replace(/[^a-z0-9]+/g, '')) || name;
}

function httpUrl(value, { media = false } = {}) {
  let raw = String(value || '').trim();
  if (!raw) return '';
  if (raw.startsWith('//')) raw = `https:${raw}`;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    // 生产环境（Vercel / FunctionWeb）只有 IPv4 出网，IPv6 组播/单播必然 ENETUNREACH，
    // 在解析层直接丢弃，避免污染频道线路池（如 Guovin 清单里约 4% 的 IPv6 条目）。
    if (media && /^\[.*\]$/.test(url.hostname)) return '';
    if (media && /\.flv$/i.test(url.pathname)) return '';
    return url.toString();
  } catch {
    return '';
  }
}

// 上游清单里常见的垃圾/占位条目：支持作者、打赏、测试、广告流、donation 等。
// 命中这些的频道直接过滤，不进入任何分组。
const JUNK_NAME_RE = /^(支持作者|打赏|捐赠|赞赏|赞助|作者支持|test|测试|demo|dummy|sample|placeholder|ad$|广告|donate|donation|thanks?|请收藏|扫码|关注|公众号|VX|wx|wechat|qrcode|免费|福利|破解|vip|会员)$/i;
const JUNK_RAW_GROUP_RE = /(支持作者|打赏|捐赠|赞赏|赞助|公众号|VX|wx|wechat|扫码|免费福利)/i;
// 部分清单把「生成时间」当台名（如 "2026-08-27 14:06:22"），这类条目只会制造重复卡片。
const JUNK_DATE_NAME_RE = /^(?:\d{4}\s*[-/.年]\s*\d{1,2}\s*[-/.月]\s*\d{1,2}|\d{1,2}\s*[:：]\s*\d{2}(?:\s*[:：]\s*\d{2})?)/;

// 省级/直辖市名：频道名里出现这些 = 地方台，不管 rawGroup 标了什么。
const PROVINCE_NAMES = ['北京', '天津', '上海', '重庆',
  '河北', '河南', '山东', '山西', '陕西', '甘肃', '青海', '辽宁', '吉林', '黑龙江',
  '江苏', '浙江', '安徽', '福建', '江西', '湖北', '湖南', '广东', '海南', '四川', '贵州', '云南',
  '广西', '内蒙古', '西藏', '宁夏', '新疆',
  '南京', '广州', '深圳', '成都', '杭州', '宁波', '苏州', '武汉', '长沙', '青岛', '大连', '厦门', '福州', '太原', '西安', '沈阳', '长春', '哈尔滨', '郑州', '合肥', '济南', '石家庄', '南宁', '昆明', '贵阳', '兰州', '银川', '西宁', '乌鲁木齐', '拉萨', '呼和浩特', '包头', '鄂尔多斯', '三亚', '珠海', '中山', '佛山', '东莞', '无锡', '常州', '徐州', '南通', '温州', '绍兴', '金华', '台州', '嘉兴', '湖州', '丽水', '衢州', '舟山', '漳州', '泉州', '莆田', '龙岩', '三明', '南平', '宁德', '萍乡', '新余', '鹰潭', '赣州', '吉安', '宜春', '抚州', '上饶'];

// 央视真正的标识：频道名必须显式命中。rawGroup 兜底条件更严格。
// 关键词前后加边界约束，避免 "DanceTV" 小写 "dancetv" 里包含 "cetv" 这种误命中。
const CCTV_NAME_RE = /(^|[\s\-_])(cctv)\s*[-]?\s*\d|(^|[\s\-_])cetv\s*[-]?\s*\d|cgtn|央视|央視|中国中央電?视|china\s*central/i;
// 全英文频道里的"伪央视"排除：Red CCTV（英国纪录片）、WCETV（美国教育）、DanceTV（EDM）等
// 关键：cctv 后面可以有空格但必须跟数字（如 "CCTV 1"），只有字母才算伪央视（如 "CCTV English"）
const CCTV_ENGLISH_BLACKLIST_RE = /(red\s+cctv|wcetv|dancetv|^cetv\b(?!\s*\d)|^cctv\b(?!\s*[\d\-+]))/i;

// 卫视名识别：频道名含 "卫视"/"衛視" 或英文 Satellite TV/Channel
const WEISHI_NAME_RE = /(卫视|衛視|satellite\s*(?:tv|channel)?)/i;

// 港澳台：频道名里显式命中台湾/澳门/香港专业台关键词。
// 上游 rawGroup 标 "港澳台频道" 不再独立生效（会把爱奇艺、半岛新闻这类错收进来）。
const HKMT_NAME_RE = /(香港|澳门|澳門|台湾|台灣|凤凰|鳳凰|tvb|hong\s*kong|macau|taiwan|now\s*(?:tv|news)|亚视|亞視|atel|八達通|澳亚|澳門|東森|东森|大爱|大愛|番薯|八大|八大|台视|台視|华视|華視|民视|民視|公视|公視|纬来|緯來|中天|非凡|壹電視|民間全民|TVBS|三立|东洋|年代|三立|卫视中文|衛視中文|东风|東風|华娱|華娛|星空|channel\s*v|mtv\s*taiwan)/i;
// 港澳台黑名单：上游 rawGroup 标港澳台但频道名明显不是（爱奇艺是大陆的、半岛新闻是中东的）
const HKMT_BLACKLIST_RE = /(爱奇艺|iqiyi|半岛|al\s*jazeera|aljazeera|卡达|qatar)/i;

// 体育
const SPORTS_RE = /(体育|體育|足球|篮球|籃球|网球|網球|斯诺克|排球|赛车|賽車|高尔夫|sports?|espn|nba|nfl|nhl|mlb|atp|wta|f1|uefa|cctv-5|cctv5)/i;

// 少儿/动画
const KIDS_RE = /(少儿|少兒|儿童|兒童|卡通|动画|動畫|幼儿|幼兒|baby|kids?|cartoon|nick|disney|boomerang|cctv-14|cctv14|cbeebies)/i;

// 影视/电影
const MOVIES_RE = /(影视|影視|电影|電影|影院|剧场|劇場|影院|劇院|movies?|films?|cinema|hbo|showtime|starz)/i;

// ---- 国际组子分类 ----
const INTL_NEWS_RE = /(news|新闻|新聞|時事|时事|al[\s._-]*jazeera|aljazeera|al[\s._-]*arabiya|al[\s._-]*alamia|hiwar|bbc|cnn|sky\s*news|ndtv|wion|arirang|anc\b|abc\b|cbs\b|nbc\b|fox\s*news|euronews|france\s*24|dw\b|deutsche\s*welle|nhk|ptv|rtl\b|zee\s*news|news\s*first|africanews)/i;
const INTL_KIDS_RE = /(cartoon|nickelodeon|disney|boomerang|baby\s*tv|cbeebies|kids?|toon|animation|nick\s*jr|pocoyo|bebetoon|mitan?zu|少儿|少兒|儿童|兒童|卡通|动画|動畫)/i;
const INTL_SPORTS_RE = /(espn|nba\b|nfl\b|nhl\b|mlb\b|sky\s*sports|bein|tnt\s*sports|ten\s*sports|supersport|golf\s*tv|fight\s*tv|ufc|boxing|racing|f1\b|formula\s*1|olympic|体育|體育|足球|籃球|篮球|网球|網球|赛车|賽車|斯诺克)/i;
const INTL_MOVIE_RE = /(movies?|films?|cinema|hbo|showtime|starz|\bamc\b|a&e|axn|sundance|hallmark|lifetime\s*tv|paramount|screen|电影|電影|影院|剧场|劇場|劇院|电视剧|劇集|drama\s*tv|serie|mystery\s*tv)/i;
const INTL_MUSIC_RE = /(music|mtv|vh1|jazz|hip\s*hop|rock\s*tv|pop\s*tv|muzik|音乐|音樂|樂園|dance|4\s*fun|muz|melody|mezzo|\bfm\b|stereo|mooz|muzik|sangeet|song|rap|beat|k-?pop|now\s*\d+|now\s*(70s|80s|90s)|hitradio|radio)/i;
const INTL_DOC_RE = /(discovery|national\s*geographic|nat\s*geo|history\s*channel|animal\s*planet|travel\s*channel|science\s*channel|documentary|food\s*network|科教|紀錄|纪录|紀實|纪实|人文|地理|自然|探索)/i;
const INTL_LIFE_RE = /(lifestyle|home\s*tv|cooking|food|travel|game|gaming|reality|fashion|shopping|religion|life\s*tv|生活|購物|购物|游戏|遊戲|宗教|時尚|时尚|健康)/i;

// ---- 其他组子分类 ----
// 市县台多为「XX一套/二套/XX公共/XX综合」这类结尾，央媒专业台则用另一套关键词。
const CITY_COUNTY_TAIL_RE = /(一套|二套|三套|四套|二台|三台|公共|社教|民社|综合|综合频道|资讯|三农|党建|视窗|图文|民生|都市|农村|乡村|生活|电视台|广播电视台)$/;
const PRO_CHANNEL_RE = /(纪录|紀錄|纪实|紀實|科教|教育|财经|財經|证券|證券|理财|理財|法治|法律|戏曲|戲曲|梨园|文艺|文藝|艺术|藝術|音乐|音樂|购物|購物|生活时尚|医学|醫學|健康|农业|農業|军事|軍事|城乡|城鄉|气象|氣象|旅游|人文|地理|发现|發現|国视|國視|金鹰|金鷹|华数|華數|风尚|風尚|家有|耀才|谈判|談判|智慧|继续教育|七彩|笑看风云|睛彩|求索|职场|職場|理想生活|星火|见证|调查|思想)/;
const GAME_CHANNEL_RE = /(游戏|遊戲|电竞|電競|弈坛|弈壇|game\s*tv|esports)/i;

// 地方台命名特征：县/区级台名往往不含省名，靠后缀识别。
// 放在央视/港澳台/卫视之后判定，避免误伤 CCTV-1综合、凤凰新闻等。
const LOCAL_NAME_RE = /(新闻综合|综合频道|公共频道|都市频道|生活频道|民生频道|文旅频道|广播电视台$|电视台$)/;
const LOCAL_SHORT_RE = /^[\u4e00-\u9fa5]{2,4}(综合|新闻)$/;
// 上游 rawGroup 明确标为地方/城市/省内 → 地方台
const LOCAL_RAW_GROUP_RE = /(地方|城市|省内|本地|县市)/i;

export function classifyLiveGroup(name, rawGroup = '') {
  const cleanName = String(name || '').normalize('NFKC').trim();
  const cleanGroup = String(rawGroup || '').normalize('NFKC').trim();
  const lowerName = cleanName.toLowerCase();
  const lowerGroup = cleanGroup.toLowerCase();

  // 1) 垃圾过滤
  if (JUNK_NAME_RE.test(lowerName) || JUNK_RAW_GROUP_RE.test(lowerGroup)) return '';

  // 2) 频道名里有省级/直辖市名 → 地方台（优先级最高，覆盖上游 rawGroup 的"央视"误标）
  //    精确匹配：先尝试城市名（2 字更具体），再尝试省/直辖市名
  if (cleanName.length >= 2) {
    // 频道名含 "卫视" → 卫视，除非是港澳台台（凤凰/星空/东风/华娱等）
    if (/卫视|衛視/.test(cleanName)) {
      if (CCTV_NAME_RE.test(cleanName)) return '央视';
      if (HKMT_NAME_RE.test(cleanName) && !HKMT_BLACKLIST_RE.test(cleanName)) return '港澳台';
      return '卫视';
    }
    for (const p of PROVINCE_NAMES) {
      if (cleanName.includes(p)) {
        // 省市命中，但频道名明确是央视的特殊处理
        if (CCTV_NAME_RE.test(cleanName) && !CCTV_ENGLISH_BLACKLIST_RE.test(cleanName)) return '央视';
        return '地方';
      }
    }
  }

  // 3) 央视：频道名必须显式命中 CCTV/CETV/CGTN/央视/央視，且不是全英文伪央视
  if (CCTV_NAME_RE.test(cleanName) && !CCTV_ENGLISH_BLACKLIST_RE.test(cleanName)) return '央视';

  // 4) 港澳台：频道名命中台湾/澳门/香港台关键词，排除黑名单
  if (HKMT_NAME_RE.test(cleanName) && !HKMT_BLACKLIST_RE.test(cleanName)) return '港澳台';

  // 5) 卫视：频道名含 "卫视"/"衛視"/Satellite
  if (WEISHI_NAME_RE.test(cleanName)) return '卫视';

  // 5.5) 地方台命名特征（县/区级台没有省名可匹配）：新闻综合、综合频道、XX综合、XX新闻 等
  if (LOCAL_NAME_RE.test(cleanName) || LOCAL_SHORT_RE.test(cleanName)) return '地方';

  // 6) 体育 / 少儿 / 影视：频道名关键词匹配
  if (SPORTS_RE.test(cleanName)) return '体育';
  if (KIDS_RE.test(cleanName)) return '少儿';
  if (MOVIES_RE.test(cleanName)) return '影视';

  // 7) 上游 rawGroup 兜底：仅限频道名不明确时，且兜底条件更严格
  if (lowerGroup) {
    // 7a) 央视兜底：rawGroup 含"央视"，**且频道名里必须含"中"字**（中国/中华/中央）
    //     避免 "法治天地"、"熊猫直播"、"金鹰纪实" 这类被上游乱标进央视的条目
    if (CCTV_NAME_RE.test(cleanGroup) && !PROVINCE_NAMES.some((p) => cleanName.includes(p)) && /中|中央/.test(cleanName)) return '央视';
    if (WEISHI_NAME_RE.test(cleanGroup)) return '卫视';
    if (LOCAL_RAW_GROUP_RE.test(lowerGroup)) return '地方';
    if (HKMT_NAME_RE.test(cleanGroup) && !HKMT_BLACKLIST_RE.test(lowerGroup)) return '港澳台';
    if (SPORTS_RE.test(cleanGroup)) return '体育';
    if (KIDS_RE.test(cleanGroup)) return '少儿';
    if (MOVIES_RE.test(cleanGroup)) return '影视';
  }

  // 8) 全英文 → 国际
  if (/^[\x00-\x7f]+$/.test(cleanName) || /international|documentary|music|general|entertainment|lifestyle|religion|travel|education|culture|business|weather/i.test(cleanName)) return '国际';

  return '其他';
}

// 国际、其他两个大组再细分：只按台名判断，老快照（未刷新）也能立刻用上新的分类。
export function classifyLiveSubGroup(name, parent) {
  const clean = String(name || '').normalize('NFKC').trim();
  if (!clean) return '';
  if (parent === '国际') {
    if (INTL_KIDS_RE.test(clean)) return '国际少儿';
    if (INTL_SPORTS_RE.test(clean)) return '国际体育';
    if (INTL_MOVIE_RE.test(clean)) return '国际影视';
    if (INTL_MUSIC_RE.test(clean)) return '国际音乐';
    if (INTL_DOC_RE.test(clean)) return '国际科教';
    if (INTL_NEWS_RE.test(clean)) return '国际新闻';
    if (INTL_LIFE_RE.test(clean)) return '国际生活';
    return '';
  }
  if (parent === '其他') {
    if (GAME_CHANNEL_RE.test(clean)) return '游戏';
    if (CITY_COUNTY_TAIL_RE.test(clean)) return '市县';
    if (PRO_CHANNEL_RE.test(clean)) return '专业';
    return '';
  }
  return '';
}

// 频道的生效分组：国际/其他先落到子分类，没有子分类时保留原组。
export function effectiveLiveGroup(channel) {
  const base = String((channel && channel.group) || '').trim();
  if (base === '国际' || base === '其他') {
    return classifyLiveSubGroup(channel && channel.name, base) || base;
  }
  return base;
}

// 特色频道：跨大组的精选集合。groups=整组收录；re=按台名收录，onlyIn 限定只收录这些大组的频道
// （境外关键词不能套到中文台上，否则「环球要闻」会把中文台也卷进来）。
export const LIVE_FEATURE_GROUPS = [
  { id: 'world-news', name: '环球要闻', desc: 'BBC、CNN、半岛、法广等海外新闻台，滚动播报世界要闻。', groups: [], onlyIn: ['国际'], re: INTL_NEWS_RE },
  { id: 'cinema', name: '影视剧场', desc: '央视影视频道与海外院线台，剧集电影轮番上映。', groups: ['影视'], onlyIn: ['国际'], re: INTL_MOVIE_RE },
  { id: 'sports', name: '赛事频道', desc: '央视体育与海外赛事台，足球篮球全天候直播。', groups: ['体育'], onlyIn: ['国际'], re: INTL_SPORTS_RE },
  { id: 'kids', name: '少儿动画', desc: '央视少儿、卡通、迪士尼与尼克，动画亲子一起看。', groups: ['少儿'], onlyIn: ['国际'], re: INTL_KIDS_RE },
  { id: 'asia-drama', name: '亚洲剧集', desc: '港澳台与亚洲剧集频道，熟悉剧集换个荧幕追。', groups: ['港澳台'], onlyIn: ['国际', '港澳台'], re: /(dramatic|drama|astro|\bmbc\b|rotana|\bosn\b|star\s*plus|\bzee\b|sony|shemaroo|tv\s*tokyo|bs\s*tv|\btbs\b|woofer|netv|waak)/i },
  { id: 'city-local', name: '市县地方', desc: '省市与地市县市台，看身边正在发生的事。', groups: ['地方'], re: CITY_COUNTY_TAIL_RE },
  { id: 'doc', name: '人文纪录', desc: '探索频道、国家地理与央视纪录，看世界的另一种打开方式。', groups: [], onlyIn: ['国际', '其他'], re: INTL_DOC_RE },
  { id: 'music', name: '音乐现场', desc: 'MTV、音乐电台与现场演出，让耳朵也放松一下。', groups: [], onlyIn: ['国际'], re: INTL_MUSIC_RE },
  { id: 'finance', name: '财经证券', desc: '财经与证券频道，行情与解读同步跟进。', groups: [], re: /(财经|財經|证券|證券|股市|理财|理財|cnbc|bloomberg|nasdaq|market\s*watch|money\s*tv|trading|耀才)/i },
  { id: 'opera', name: '戏曲文艺', desc: '戏曲、梨园与文艺频道，国粹与舞台一次看够。', groups: [], re: /(戏曲|戲曲|梨园|京剧|文艺|文藝|艺术|藝術|国戏|七彩戲劇|opera)/i },
  { id: 'life-shop', name: '生活购物', desc: '生活时尚与购物频道，看好物也看生活。', groups: [], re: /(购物|購物|生活时尚|风尚购物|風尚购物|家有购物|美食|烹饪|厨房|健康|养生|旅游|qvc|购物台|shop)/i },
  { id: 'game', name: '游戏竞技', desc: '游戏风云与电竞频道，赛事解说别错过。', groups: [], re: GAME_CHANNEL_RE },
  { id: 'uhd', name: '4K 超清', desc: '4K 与超高清频道，画质党的心头好。', groups: [], re: /(4k|8k|uhd|超高清|纯享|蓝光)/i },
];

export function liveFeatureIds(channel) {
  const name = String((channel && channel.name) || '');
  const group = String((channel && channel.group) || '');
  const ids = [];
  for (const feature of LIVE_FEATURE_GROUPS) {
    const byGroup = feature.groups.includes(group);
    const byName = feature.re.test(name) && (!feature.onlyIn || feature.onlyIn.includes(group));
    if (byGroup || byName) ids.push(feature.id);
  }
  return ids;
}

// 分组统计：父组（国际/其他）含子分类数量，子分类单独给一份。
export function liveGroupCounts(channels) {
  const list = channels || [];
  const effective = list.map((channel) => effectiveLiveGroup(channel));
  const groups = LIVE_GROUP_NAMES.map((name) => {
    const subs = LIVE_GROUP_SUBGROUPS[name] || [];
    const count = effective.reduce((sum, group) => (group === name || subs.includes(group) ? sum + 1 : sum), 0);
    return { id: name, name, count };
  }).filter((group) => group.count > 0);
  const subGroups = Object.entries(LIVE_GROUP_SUBGROUPS).map(([parent, ids]) => ({
    parent,
    items: ids.map((id) => ({ id, name: id, count: effective.filter((group) => group === id).length })).filter((item) => item.count > 0),
  })).filter((entry) => entry.items.length);
  return { groups, subGroups };
}

export function liveFeatureCounts(channels) {
  const list = channels || [];
  return LIVE_FEATURE_GROUPS.map((feature) => ({
    id: feature.id,
    name: feature.name,
    desc: feature.desc,
    count: list.filter((channel) => liveFeatureIds(channel).includes(feature.id)).length,
  })).filter((feature) => feature.count > 0);
}

function splitExtinf(line) {
  let quote = '';
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if ((ch === '"' || ch === "'") && line[i - 1] !== '\\') quote = quote === ch ? '' : (quote || ch);
    if (ch === ',' && !quote) return [line.slice(0, i), line.slice(i + 1).trim()];
  }
  return [line, ''];
}

function extinfAttributes(value) {
  const attrs = {};
  const re = /([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+))/g;
  let match;
  while ((match = re.exec(value))) attrs[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? '';
  return attrs;
}

export function parseM3U(text, source = '') {
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/);
  const rows = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (!/^#EXTINF:/i.test(lines[i].trim())) continue;
    const [head, commaName] = splitExtinf(lines[i].trim());
    const attrs = extinfAttributes(head);
    const name = cleanName(commaName || attrs['tvg-name']);
    let url = '';
    let cursor = i;
    while (++cursor < lines.length) {
      const candidate = lines[cursor].trim();
      if (!candidate || candidate.startsWith('#')) continue;
      url = httpUrl(candidate, { media: true });
      i = cursor;
      break;
    }
    if (!name || !url) continue;
    const rawGroup = String(attrs['group-title'] || '').normalize('NFKC').trim();
    const group = classifyLiveGroup(name, rawGroup);
    if (!group) continue;  // 垃圾/不可分类条目过滤
    rows.push({
      name,
      tvgId: String(attrs['tvg-id'] || '').trim(),
      logo: httpUrl(attrs['tvg-logo']),
      rawGroup,
      group,
      url,
      source: String(source || '').trim(),
    });
  }
  return rows;
}

// 台名与 URL 的频道标识必须一致：拦截「名字对、地址是隔壁台」的错标线路。
// 典型：采集端拿 cctv5p（CCTV-5+）顶替 CCTV-5。URL 里没有可识别的 cctv 标识时放行。
export function isChannelLineConsistent(name, url) {
  const n = /CCTV[\s-]?(\d{1,2})(\+)?/i.exec(String(name || ''));
  if (!n) return true;
  const u = /cctv[_-]?(\d{1,2})(plus|p|hd)?/i.exec(String(url || ''));
  if (!u) return true;
  if (Number(n[1]) !== Number(u[1])) return false;
  const namePlus = Boolean(n[2]);
  const urlPlus = /^(p|plus)$/i.test(u[2] || '');
  return namePlus === urlPlus;
}

// 同一路流会以不同台名出现在多个清单（「央视综合」/「CCTV-1」、「湖南卫视」/「Hunan TV」）。
// 按线路集合重叠度合并：Jaccard ≥ 0.5 视为同一频道，并要求簇内任意两台都达标（完全连接），
// 避免只靠一条错标线路把不同频道串成大杂烩。
const LIVE_URL_MERGE_THRESHOLD = 0.5;

function liveLineJaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const url of a) if (b.has(url)) shared += 1;
  if (!shared) return 0;
  return shared / (a.size + b.size - shared);
}

function mergeSameStreamChannels(channels) {
  const list = channels.filter((channel) => channel && channel.lines && channel.lines.length);
  if (list.length < 2) return channels;
  const lineSets = list.map((channel) => new Set(channel.lines.map((line) => line.url)));
  const urlIndex = new Map();
  lineSets.forEach((set, index) => {
    for (const url of set) {
      if (!urlIndex.has(url)) urlIndex.set(url, []);
      urlIndex.get(url).push(index);
    }
  });
  const pairs = new Map();
  for (const ids of urlIndex.values()) {
    for (let x = 0; x < ids.length; x += 1) {
      for (let y = x + 1; y < ids.length; y += 1) {
        const i = ids[x];
        const j = ids[y];
        const pairKey = i < j ? `${i}:${j}` : `${j}:${i}`;
        if (pairs.has(pairKey)) continue;
        const score = liveLineJaccard(lineSets[i], lineSets[j]);
        if (score >= LIVE_URL_MERGE_THRESHOLD) pairs.set(pairKey, [score, Math.min(i, j), Math.max(i, j)]);
      }
    }
  }
  if (!pairs.size) return channels;
  const edges = [...pairs.values()].sort((a, b) => b[0] - a[0] || a[1] - b[1] || a[2] - b[2]);
  const parent = list.map((_, index) => index);
  const groups = new Map(list.map((_, index) => [index, [index]]));
  const find = (start) => {
    let root = start;
    while (parent[root] !== root) root = parent[root];
    let cursor = start;
    while (parent[cursor] !== root) {
      const next = parent[cursor];
      parent[cursor] = root;
      cursor = next;
    }
    return root;
  };
  for (const [, i, j] of edges) {
    const ri = find(i);
    const rj = find(j);
    if (ri === rj) continue;
    const left = groups.get(ri);
    const right = groups.get(rj);
    let compatible = true;
    for (const a of left) {
      for (const b of right) {
        if (liveLineJaccard(lineSets[a], lineSets[b]) < LIVE_URL_MERGE_THRESHOLD) { compatible = false; break; }
      }
      if (!compatible) break;
    }
    if (!compatible) continue;
    const root = ri < rj ? ri : rj;
    const child = root === ri ? rj : ri;
    parent[child] = root;
    groups.set(root, groups.get(root).concat(groups.get(child)));
    groups.delete(child);
  }
  if (groups.size === list.length) return channels;
  // 代表台优先取分组明确、名称更完整的那台（垃圾名/缩写名会输给正式台名）。
  const nameScore = (channel) => (channel.group && channel.group !== '其他' ? 1000 : 0) + String(channel.name || '').length;
  const replaced = new Set();
  for (const indexes of groups.values()) {
    if (indexes.length < 2) continue;
    const members = indexes.map((index) => list[index]).sort((a, b) => nameScore(b) - nameScore(a));
    const primary = members[0];
    const lines = [];
    for (const member of members) {
      for (const line of member.lines) {
        if (lines.some((item) => item.url === line.url)) continue;
        if (!isChannelLineConsistent(primary.name, line.url)) continue;
        lines.push(line);
      }
    }
    if (lines.length) primary.lines = lines.slice(0, 5);
    if (!primary.tvgId) primary.tvgId = (members.find((m) => m.tvgId) || {}).tvgId || '';
    if (!primary.logo) primary.logo = (members.find((m) => m.logo) || {}).logo || '';
    if (!primary.group || primary.group === '其他') {
      const fallback = members.find((m) => m.group && m.group !== '其他');
      if (fallback) primary.group = fallback.group;
    }
    for (const member of members) if (member !== primary) replaced.add(member);
  }
  return channels.filter((channel) => !replaced.has(channel));
}

export function mergeLiveChannels(entries) {
  const byName = new Map();
  const rawGroupMap = new Map(); // key → 该频道出现过的所有上游 rawGroup，用于合并后二次归类
  for (const entry of entries || []) {
    const name = cleanName(entry && entry.name);
    const url = httpUrl(entry && entry.url, { media: true });
    const key = nameKey(name);
    if (!name || !url || !key) continue;
    if (JUNK_DATE_NAME_RE.test(name)) continue;
    const entryRawGroup = String((entry && entry.rawGroup) || '').normalize('NFKC').trim();
    if (entryRawGroup) {
      if (!rawGroupMap.has(key)) rawGroupMap.set(key, new Set());
      rawGroupMap.get(key).add(entryRawGroup);
    }
    let channel = byName.get(key);
    if (!channel) {
      channel = {
        id: `live-${crypto.createHash('sha1').update(key).digest('hex').slice(0, 16)}`,
        name: canonicalDisplayName(name),
        tvgId: String(entry.tvgId || '').trim(),
        logo: httpUrl(entry.logo),
        group: entry.group || classifyLiveGroup(canonicalDisplayName(name), entry.rawGroup),
        lines: [],
      };
      byName.set(key, channel);
    }
    if (!channel.tvgId && entry.tvgId) channel.tvgId = String(entry.tvgId).trim();
    if (!channel.logo && entry.logo) channel.logo = httpUrl(entry.logo);
    if (!channel.lines.some((line) => line.url === url)) {
      if (!isChannelLineConsistent(channel.name, url)) continue;
      channel.lines.push({ url, source: String(entry.source || '').trim() || '直播源' });
    }
  }
  // 不再在此处丢弃 HTTP 线路：
  // 1) 前端 preferredLiveLine() 自动优先选 HTTPS
  // 2) HTTP 线路自动通过 /live-proxy.m3u8 代理，不会触发 mixed content
  // 所有源合并进 lines[]，客户端按顺序 fallback
  for (const [key, channel] of byName) {
    // 合并后二次归类：首个出现的源 rawGroup 可能为空（如 o_s_cn），导致落到"其他"。
    // 用该频道所有上游 rawGroup 再试一次，能明确归类就纠正。
    if (!channel.group || channel.group === '其他') {
      for (const rg of rawGroupMap.get(key) || []) {
        const g = classifyLiveGroup(channel.name, rg);
        if (g && g !== '其他') { channel.group = g; break; }
      }
    }
    // 每个频道最多保留 5 条线路（避免合并过多垃圾备选）
    if (channel.lines.length > 5) channel.lines = channel.lines.slice(0, 5);
  }
  // 再按线路集合把「同流不同名」的台合并成一张卡片，多线路保留在 lines 里。
  return mergeSameStreamChannels([...byName.values()]).sort(compareLiveChannels);
}

export function queryLiveChannels(channels, { group = '', feature = '', wd = '', page = 1, size = 60 } = {}) {
  const pageSize = Math.max(1, Math.min(100, Number.parseInt(size, 10) || 60));
  const key = nameKey(wd);
  const groupFilter = String(group || '').trim();
  const featureFilter = String(feature || '').trim();
  const subs = LIVE_GROUP_SUBGROUPS[groupFilter] || [];
  const filtered = (channels || []).filter((channel) => {
    if (featureFilter) {
      if (!liveFeatureIds(channel).includes(featureFilter)) return false;
    } else if (groupFilter) {
      const effective = effectiveLiveGroup(channel);
      if (effective !== groupFilter && !subs.includes(effective)) return false;
    }
    return !key || nameKey(channel.name).includes(key);
  });
  const total = filtered.length;
  const pagecount = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.max(1, Math.min(pagecount, Number.parseInt(page, 10) || 1));
  return {
    list: filtered.slice((current - 1) * pageSize, current * pageSize).map((channel) => ({
      ...channel,
      subGroup: classifyLiveSubGroup(channel.name, channel.group),
    })),
    total,
    page: current,
    pagecount: pagecount,
    size: pageSize,
  };
}

function m3uAttr(value) {
  return String(value || '').replace(/["\r\n]/g, ' ').trim();
}

export function buildLiveM3U(channels) {
  const lines = [`#EXTM3U x-tvg-url="${LIVE_EPG_URL}"`];
  for (const channel of channels || []) {
    for (const line of channel.lines || []) {
      lines.push(`#EXTINF:-1 tvg-id="${m3uAttr(channel.tvgId)}" tvg-name="${m3uAttr(channel.name)}" tvg-logo="${m3uAttr(channel.logo)}" group-title="${m3uAttr(channel.group)}",${channel.name.replace(/[\r\n]/g, ' ')}`);
      lines.push(line.url);
    }
  }
  return `${lines.join('\n')}\n`;
}

// 迷你精选清单：只保留央视 + 卫视 + 港澳台 + 主要地方，并限制每台线路数。
// 播放器用它做「精选源」首屏/测速优选，避免在万级频道里翻找；线路顺序沿用合并结果
// （本地精选 -live.m3u 始终排在最前，所以 lines[0] 就是已探测过的优先线路）。
const MINI_CCTV_MAX = 30;
const MINI_WEISHI_MAX = 40;
const MINI_GANGAO_MAX = 12;
const MINI_LOCAL_MAX = 18;
const MINI_PROVINCES = ['北京', '上海', '广东', '江苏', '浙江', '湖南', '山东', '安徽', '天津', '重庆',
  '福建', '河南', '湖北', '四川', '辽宁', '陕西', '江西', '广西', '云南', '黑龙江'];

export function buildLiveMiniM3U(channels, { maxChannels = 100, maxLines = 2 } = {}) {
  const cctv = [];
  const weishi = [];
  const gangao = [];
  const local = [];
  for (const channel of channels || []) {
    if (!channel || !Array.isArray(channel.lines) || !channel.lines.length) continue;
    if (channel.group === '央视') cctv.push(channel);
    else if (channel.group === '卫视') weishi.push(channel);
    else if (channel.group === '港澳台') gangao.push(channel);
    else if (channel.group === '地方') local.push(channel);
  }
  // 组内统一按「健康（正常 > 未知 > 异常）→ 国内热度」排序，异常台自然落到切片末尾被淘汰。
  cctv.sort(compareLiveChannels);
  weishi.sort(compareLiveChannels);
  gangao.sort(compareLiveChannels);
  local.sort(compareLiveChannels);
  // 地方台按省份优先级各取一条；同省内优先可播的台，再按「新闻综合 > 综合 > 都市」。
  const localScore = (channel) => {
    const name = String(channel.name || '');
    if (name.includes('新闻综合')) return 3;
    if (name.includes('综合')) return 2;
    if (name.includes('都市')) return 1;
    return 0;
  };
  const pickedLocal = [];
  for (const province of MINI_PROVINCES) {
    if (pickedLocal.length >= MINI_LOCAL_MAX) break;
    const candidates = local.filter((channel) => !pickedLocal.includes(channel) && String(channel.name).includes(province));
    if (!candidates.length) continue;
    candidates.sort((a, b) => liveHealthTier(a) - liveHealthTier(b) || localScore(b) - localScore(a) || compareLiveChannels(a, b));
    pickedLocal.push(candidates[0]);
  }
  for (const channel of local) {
    if (pickedLocal.length >= MINI_LOCAL_MAX) break;
    if (!pickedLocal.includes(channel)) pickedLocal.push(channel);
  }
  const selected = [
    ...cctv.slice(0, MINI_CCTV_MAX),
    ...weishi.slice(0, MINI_WEISHI_MAX),
    ...gangao.slice(0, MINI_GANGAO_MAX),
    ...pickedLocal,
  ].slice(0, Math.max(1, maxChannels));
  const lines = [`#EXTM3U x-tvg-url="${LIVE_EPG_URL}"`];
  for (const channel of selected) {
    for (const line of channel.lines.slice(0, Math.max(1, maxLines))) {
      lines.push(`#EXTINF:-1 tvg-id="${m3uAttr(channel.tvgId)}" tvg-name="${m3uAttr(channel.name)}" tvg-logo="${m3uAttr(channel.logo)}" group-title="${m3uAttr(channel.group)}",${channel.name.replace(/[\r\n]/g, ' ')}`);
      lines.push(line.url);
    }
  }
  return `${lines.join('\n')}\n`;
}

export class LiveCollector {
  constructor({ sources = DEFAULT_LIVE_SOURCES, fetchText, ttl = 86400000, disableLocal = false, loadLocalSources, loadCustomSources, loadPersisted, persist } = {}) {
    if (typeof fetchText !== 'function') throw new Error('fetchText is required');
    this.sources = sources;
    this.fetchText = fetchText;
    this.loadLocalSources = typeof loadLocalSources === 'function' ? loadLocalSources : readLocalLiveSources;
    this.loadCustomSources = typeof loadCustomSources === 'function' ? loadCustomSources : null;
    this.ttl = Math.max(0, Number(ttl) || 0);
    this.disableLocal = disableLocal;
    // 可选持久化：loadPersisted() 读库内快照，persist(snapshot) 采集成功后写库。
    this.loadPersisted = typeof loadPersisted === 'function' ? loadPersisted : null;
    this.persist = typeof persist === 'function' ? persist : null;
    this.snapshot = null;
    this.inflight = null;
    this.inflightStarted = 0;
    this.retryAfter = 0;
  }

  async collect() {
    const sources = [];
    const entries = [];
    // 常驻本地补充源（文件名以 -live.m3u 结尾）：先于远端进入，使其线路排在 lines[0] 优先播放
    if (!this.disableLocal) {
      for (const src of (await this.loadLocalSources()).filter((item) => item.always)) {
        const rows = parseM3U(src.text, src.name);
        if (rows.length) {
          entries.push(...rows);
          sources.push({ name: src.name, url: '(本地)', ok: true, count: rows.length, local: true });
        }
      }
    }
    // 后台自定义源（DB live_custom_sources）
    // url 为 http(s) 时优先实时拉取；失败或没有 url（内联文本）时回退到入库的 payload。
    // always=1 的线路排在远端源之前（优先级最高），其余排在远端源之后。
    const deferredCustom = [];
    if (this.loadCustomSources) {
      let customList = [];
      try { customList = await this.loadCustomSources(); } catch {}
      for (const src of customList) {
        let text = '';
        let via = '';
        if (/^https?:\/\//i.test(src.url || '')) {
          try { text = await this.fetchText(src.url); via = 'url'; } catch { text = ''; }
        }
        if (!text && src.payload) { text = src.payload; via = 'payload'; }
        if (!text) {
          sources.push({ name: `自定义-${src.name}`, url: src.url || '(内联文本)', ok: false, count: 0, error: '清单为空或拉取失败', custom: true });
          continue;
        }
        const rows = parseM3U(text, src.name);
        if (!rows.length) {
          sources.push({ name: `自定义-${src.name}`, url: src.url || '(内联文本)', ok: false, count: 0, error: '无可分类频道', custom: true });
          continue;
        }
        if (src.always) entries.push(...rows);
        else deferredCustom.push(...rows);
        sources.push({ name: `自定义-${src.name}`, url: src.url || '(内联文本)', ok: true, count: rows.length, custom: true, always: Boolean(src.always), via });
      }
    }
    // 串行采集：源在 DEFAULT_LIVE_SOURCES 里的顺序 = 线路优先级
    // 先采到的源 → 频道的 lines[0]，后采到的追加到 lines[1+]
    const remoteBase = entries.length;
    for (const source of this.sources) {
      try {
        const text = await this.fetchText(source.url);
        const rows = parseM3U(text, source.name);
        if (!rows.length) throw new Error('清单无有效频道');
        // === 分片可达性探针 ===
        // 只对"运营商内网清单"做探针——它们会 302 重定向到鉴权接口，过期后全返回 error code 1034。
        // 特征：host 含 cmvideo（移动 IPTV）、PLTV（电信 IPTV）、或 fanmingming/m3u.ibert.me 聚合的运营商源。
        // iptv-org 系列源是全球公网 CDN，即使部分区域性频道挂了也不会全死，跳过探针省时间。
        const NEED_PROBE = /cmvideo|PLTV|wasulive/i.test(source.url) || /fmml|ycl_iptv/.test(source.name);
        let probePass = true;
        if (NEED_PROBE && rows.length >= 5) {
          const probeRows = rows.filter((r) => /^https?:/i.test(r.url)).slice(0, 5);
          if (probeRows.length >= 1) {
            // 并行 5 条，5s 超时，快速出结果
            const probeResults = await Promise.all(probeRows.map(async (probe) => {
              try {
                const fragment = await Promise.race([
                  this.fetchText(probe.url),
                  new Promise((_, rej) => setTimeout(() => rej(new Error('probe-timeout')), 5000)),
                ]);
                return fragment.replace(/^\uFEFF/, '').trimStart().startsWith('#EXTM3U');
              } catch { return false; }
            }));
            const probeOk = probeResults.filter(Boolean).length;
            probePass = probeOk >= Math.max(2, Math.ceil(probeRows.length * 0.4)); // ≥40% 且至少 2 条
          }
        }
        if (!probePass) {
          sources.push({ name: source.name, url: source.url, ok: false, count: rows.length, error: '分片探针未通过（运营商鉴权/封禁）', probeFailed: true });
          continue;
        }
        entries.push(...rows);
        sources.push({ name: source.name, url: source.url, ok: true, count: rows.length });
      } catch (error) {
        sources.push({ name: source.name, url: source.url, ok: false, count: 0, error: String((error && error.message) || error).trim() });
      }
    }
    // 远端源全部为空时，才把剩余的本地兜底清单并进来
    let allRemoteDown = false;
    if (entries.length === remoteBase && !this.disableLocal) {
      allRemoteDown = true;
      for (const src of (await this.loadLocalSources()).filter((item) => !item.always)) {
        const rows = parseM3U(src.text, src.name);
        if (rows.length) {
          entries.push(...rows);
          sources.push({ name: src.name, url: '(本地)', ok: true, count: rows.length, local: true });
        }
      }
    }
    // 非 always 的自定义源排在所有远端源之后（线路优先级最低）
    if (deferredCustom.length) entries.push(...deferredCustom);
    if (!entries.length) throw new Error('所有直播清单源暂不可用');
    const channels = mergeLiveChannels(entries);
    const counts = liveGroupCounts(channels);
    return {
      updatedAt: new Date().toISOString(),
      stale: allRemoteDown,
      channels,
      groups: counts.groups,
      subGroups: counts.subGroups,
      features: liveFeatureCounts(channels),
      sources: this.sources.map((source) => sources.find((item) => item.url === source.url)).concat(sources.filter((item) => item.local)),
    };
  }

  // 后台增删改自定义源后调用：丢弃内存快照，并跳过下一次的「读库快照」，
  // 保证新配置能立刻体现在下一轮采集里（否则会命中库里 24h 内的旧快照）。
  invalidate() {
    this.snapshot = null;
    this.retryAfter = 0;
    this.skipPersistedOnce = true;
  }

  async getSnapshot({ force = false } = {}) {
    const now = Date.now();
    const skipPersisted = this.skipPersistedOnce === true;
    this.skipPersistedOnce = false;
    if (!force && this.snapshot) {
      if (this.ttl > 0 && now - Date.parse(this.snapshot.updatedAt) < this.ttl) return this.snapshot;
      if (now < this.retryAfter) return { ...this.snapshot, stale: true };
    }
    if (this.inflight) {
      // Workers 的 Promise 是请求作用域的：直接 await 别的请求创建的 inflight，
      // 源请求结束后它永远不会 settle（cross_request_promise_resolution），
      // 其 finally 也不会执行，inflight 永久卡死，后续请求全部报
      // 「This promise was created by a request that has since ended」。
      // 状态可以共享、Promise 不行：用本请求自己的定时器轮询采集结果；
      // 超过 2 分钟还没结束的 inflight 视为源请求已死，丢弃并重新采集。
      if (Date.now() - this.inflightStarted > 120000) {
        this.inflight = null;
      } else {
        const waitDeadline = Date.now() + 25000;
        while (this.inflight && Date.now() < waitDeadline && Date.now() - this.inflightStarted <= 120000) {
          await new Promise((resolve) => setTimeout(resolve, 300));
        }
        if (this.inflight) {
          if (Date.now() - this.inflightStarted > 120000) this.inflight = null;
          else throw new Error('直播源采集中，请稍后重试');
        }
        if (!this.inflight) {
          if (this.snapshot) return this.snapshot;
          // inflight 正常结束却没有快照 = 采集失败；被丢弃的卡死 inflight 则落到下面重采。
          if (Date.now() - this.inflightStarted <= 120000) throw new Error('直播源采集失败，请稍后重试');
        }
      }
    }
    this.inflightStarted = Date.now();
    this.inflight = (async () => {
      // 冷启动先读库内快照：TTL 内直接命中，过期也先留作兜底（采集失败时按 stale 返回）。
      if (!this.snapshot && this.loadPersisted && !skipPersisted) {
        try {
          const persisted = await this.loadPersisted();
          if (persisted && Array.isArray(persisted.channels) && persisted.channels.length) {
            this.snapshot = persisted;
            if (!force && this.ttl > 0 && Date.now() - Date.parse(persisted.updatedAt) < this.ttl) return persisted;
          }
        } catch (error) {
          console.warn(`[quying] live snapshot load failed: ${String((error && error.message) || error)}`);
        }
      }
      try {
        const snapshot = await this.collect();
        this.snapshot = snapshot;
        this.retryAfter = 0;
        if (this.persist) {
          // 写库必须等待完成再返回：serverless 实例随时可能回收，吞错会导致快照永远落不了库。
          await this.persist(snapshot).catch((error) => {
            console.warn(`[quying] live snapshot persist failed: ${String((error && error.message) || error)}`);
          });
        }
        return snapshot;
      } catch (error) {
        this.retryAfter = Date.now() + 60000;
        if (this.snapshot) return { ...this.snapshot, stale: true };
        throw error;
      }
    })().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }
}
