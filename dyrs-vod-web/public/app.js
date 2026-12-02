// 趣影 Web 前端 — 纯原生 JS，零依赖
(() => {
  'use strict';

  const app = document.getElementById('app');
  const statusPill = document.getElementById('statusPill');
  const modal = document.getElementById('modal');
  const modalCard = document.getElementById('modalCard');

  const CATEGORIES = [
    { group: '分类', items: [
      { t: '', name: '全部', color: 'var(--accent)' },
      { t: '1', name: '电影', color: '#4a9eff', subs: [
        { t: 21, name: '动作' }, { t: 22, name: '喜剧' }, { t: 23, name: '恐怖' },
        { t: 24, name: '科幻' }, { t: 25, name: '爱情' }, { t: 26, name: '剧情' },
        { t: 27, name: '战争' }, { t: 28, name: '纪录' }, { t: 50, name: '动画' },
      ]},
      { t: '2', name: '电视剧', color: '#a78bfa', subs: [
        { t: 31, name: '国产剧' }, { t: 32, name: '欧美剧' }, { t: 33, name: '港剧' },
        { t: 34, name: '韩剧' }, { t: 35, name: '台剧' }, { t: 36, name: '日剧' },
        { t: 37, name: '海外剧' }, { t: 38, name: '泰剧' },
      ]},
      { t: '3', name: '综艺', color: '#f59e0b', subs: [
        { t: 46, name: '大陆综艺' }, { t: 47, name: '港台综艺' },
        { t: 48, name: '日韩综艺' }, { t: 49, name: '欧美综艺' },
      ]},
      { t: '4', name: '动漫', color: '#10b981', subs: [
        { t: 40, name: '国产动漫' }, { t: 41, name: '日韩动漫' },
        { t: 42, name: '欧美动漫' }, { t: 43, name: '港台动漫' },
      ]},
      { t: '5', name: '短剧', color: '#ec4899', subs: [
        { t: 59, name: '重生民国' }, { t: 60, name: '穿越年代' },
        { t: 61, name: '现代言情' }, { t: 62, name: '反转爽文' },
        { t: 63, name: '女恋总裁' }, { t: 66, name: '古装仙侠' },
      ]},
      { t: '6', name: '预告片', color: '#38bdf8' },
      { t: '7', name: '体育', color: '#84cc16', subs: [
        { t: 54, name: '足球' }, { t: 55, name: '篮球' },
        { t: 56, name: '网球' }, { t: 57, name: '斯诺克' },
      ]},
    ]},
  ];

  // 榜单（排序）不是一级分类，单独展示在年份筛选下面。
  const RANKS = [
    { t: 'new', name: '最新' },
    { t: 'hot', name: '最热' },
    { t: 'score', name: '高分推荐' },
  ];


  const YEARS = [
    { y: '', name: '全部' },
    { y: '2026', name: '2026' },
    { y: '2025', name: '2025' },
    { y: '2024', name: '2024' },
    { y: '2023', name: '2023' },
    { y: '2022', name: '2022' },
    { y: '2021', name: '2021' },
    { y: '2020', name: '2020' },
    { y: 'older', name: '更早' },
  ];

  const state = { view: 'home', t: '', year: '', pg: 1, pagesize: 40, q: '', total: 0, pageCount: 1, list: [], loading: false, searching: false, error: '' };
  const bootParams = new URLSearchParams(location.search);
  const playbackFailed = bootParams.get('error') === 'playback';
  if (playbackFailed) {
    bootParams.delete('error');
    const query = bootParams.toString();
    history.replaceState(null, '', `${location.pathname}${query ? `?${query}` : ''}${location.hash}`);
  }

  // ---- helpers ----
  function el(tag, attrs = {}, children = []) {
    const e = document.createElement(tag);
    for (const k in attrs) {
      if (k === 'class') e.className = attrs[k];
      else if (k === 'html') e.innerHTML = attrs[k];
      else if (k.startsWith('on') && typeof attrs[k] === 'function') e.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] != null && attrs[k] !== false) e.setAttribute(k, attrs[k]);
    }
    (Array.isArray(children) ? children : [children]).forEach((c) => {
      if (c == null || c === false) return;
      e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return e;
  }
  const clear = (n) => { while (n.firstChild) n.removeChild(n.firstChild); };

  // ---- 账号：HttpOnly Cookie 会话 + 登录/注册弹窗 ----
  let auth = null;
  // 第三方登录入口开关：由服务端 /api/auth/oauth/providers 决定，未配置时隐藏按钮。
  let oauthConfig = { google: false, github: false };

  async function refreshOAuthProviders() {
    try {
      const res = await fetch('/api/auth/oauth/providers', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
      if (!res.ok) return;
      const data = await res.json();
      if (data && data.ok && data.providers) {
        oauthConfig = { google: Boolean(data.providers.google), github: Boolean(data.providers.github) };
      }
    } catch { /* 忽略：未配置或离线时只保留账号密码登录 */ }
  }

  const OAUTH_ERRORS = {
    not_configured: '该登录方式尚未配置',
    state: '授权状态已过期，请重新发起登录',
    denied: '你取消了授权',
    no_email: '第三方账号未提供已验证邮箱',
    no_account: '该邮箱还没有趣影账号，请先用激活码注册',
    not_activated: '账号未激活或已过期，请使用激活码续期',
    disabled: '账号已停用',
    failed: '第三方登录失败，请稍后重试',
  };

  // 展示时把 token 替换为「授权令牌」，复制/请求仍使用真实值。
  function authPlaceholderText(text) {
    if (!auth || !auth.token) return String(text);
    return String(text).split(encodeURIComponent(auth.token)).join('授权令牌').split(auth.token).join('授权令牌');
  }

  function authLink(path) {
    if (!auth || !auth.token || !/^\//.test(path)) return path;
    const sep = path.includes('?') ? '&' : '?';
    return `${path}${sep}token=${encodeURIComponent(auth.token)}`;
  }

  async function refreshAuth() {
    try {
      const res = await fetch('/api/auth/me', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
      if (!res.ok) { auth = null; return null; }
      const data = await res.json();
      auth = data && data.ok && data.account ? { ...data.account, token: data.token } : null;
      return auth;
    } catch {
      auth = null;
      return null;
    }
  }

  function updateAuthButton() {
    const btn = document.getElementById('authBtn');
    if (!btn) return;
    btn.textContent = auth ? auth.username : '登录';
    btn.classList.toggle('authed', Boolean(auth));
  }

  async function api(path, opts = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeout || 30000);
    try {
      const res = await fetch(path, {
        method: opts.method || 'GET',
        credentials: 'same-origin',
        headers: { Accept: 'application/json', ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
        body: opts.body ? JSON.stringify(opts.body) : undefined,
        signal: controller.signal,
      });
      const text = await res.text();
      let data = null;
      try { data = JSON.parse(text); } catch { /* non-json */ }
      if (res.status === 401) {
        // 首页/推荐接口在未登录时静默失败，避免一进站就弹登录框；显式操作仍会弹窗。
        if (!opts.silent401) openAuthModal('login');
        const error = new Error('请先登录账号');
        error.code = 'AUTH_REQUIRED';
        throw error;
      }
      if (!res.ok || (data && data.ok === false)) {
        const msg = (data && data.error) || (data && data.msg) || `HTTP ${res.status}`;
        const error = new Error(msg);
        if (data && data.code) error.code = data.code;
        if (data && data.email) error.email = data.email;
        throw error;
      }
      return data;
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('请求超时，上游响应过慢，请稍后重试');
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  function spinner(text = '加载中…') { return el('div', { class: 'loading' }, [el('div', { class: 'spinner' }), el('div', { style: 'margin-top:12px' }, text)]); }

  function banner(type, msg) { return el('div', { class: `banner ${type}` }, msg); }
  // 顶部浮层提示：用于邮箱验证成功/失败等一次性反馈。
  function flash(msg, type = 'ok') {
    const node = banner(type, msg);
    node.classList.add('flash-banner');
    document.body.appendChild(node);
    setTimeout(() => node.remove(), 4500);
  }

  // ---- health ----
  async function refreshHealth() {
    try {
      const h = await api('/api/health');
      statusPill.textContent = '接口正常';
      statusPill.className = 'status-pill ok';
      return true;
    } catch {
      statusPill.textContent = '上游接口不可达';
      statusPill.className = 'status-pill bad';
      return false;
    }
  }

  // ---- grid ----
  function card(item) {
    const pic = item.vod_pic || '';
    const cardEl = el('div', { class: 'card', onclick: () => openDetail(item.vod_id) });
    const poster = el('div', { class: 'poster loading' });
    const showPlaceholder = () => {
      poster.classList.remove('loading');
      poster.style.backgroundImage = '';
      if (!poster.querySelector('.placeholder')) poster.appendChild(el('div', { class: 'placeholder' }, '暂无海报'));
    };
    if (pic) {
      const img = new Image();
      img.onload = () => {
        poster.style.backgroundImage = `url("${pic.replace(/"/g, '%22')}")`;
        poster.classList.remove('loading');
      };
      img.onerror = showPlaceholder;
      img.src = pic;
      // 海报长时间未返回时也要有可见反馈，避免出现空白卡片。
      setTimeout(() => { if (poster.classList.contains('loading')) poster.classList.add('slow'); }, 6000);
    } else {
      showPlaceholder();
    }
    if (item.vod_remarks) poster.appendChild(el('span', { class: 'badge' }, String(item.vod_remarks)));
    const meta = el('div', { class: 'meta' }, [
      el('p', { class: 'title', title: item.vod_name || '' }, item.vod_name || '未命名'),
      el('div', { class: 'sub' }, [
        item.type_name ? el('span', {}, item.type_name) : null,
        item.vod_year ? el('span', {}, item.vod_year) : null,
        item.vod_area ? el('span', {}, item.vod_area) : null,
      ].filter(Boolean)),
    ]);
    cardEl.appendChild(poster);
    cardEl.appendChild(meta);
    return cardEl;
  }

  function yearMatches(item) {
    if (!state.year) return true;
    const y = parseInt(item.vod_year, 10);
    if (!y) return false;
    if (state.year === 'older') return y < 2020;
    return String(y) === state.year;
  }

  function renderGrid() {
    const grid = el('div', { class: 'grid' });
    if (!state.list.length) {
      return el('div', { class: 'empty' }, '暂无数据');
    }
    const items = state.list.filter(yearMatches);
    if (!items.length) {
      return el('div', { class: 'empty' }, '当前页没有符合条件的影片，可翻页或切换筛选条件');
    }
    items.forEach((it) => grid.appendChild(card(it)));
    return grid;
  }

  function renderPager() {
    if (state.pageCount <= 1) return null;
    const prev = state.pg > 1
      ? el('button', { class: 'btn ghost', disabled: state.loading, onclick: () => changePage(state.pg - 1) }, '上一页')
      : null;
    const next = state.pg < state.pageCount
      ? el('button', { class: 'btn ghost', disabled: state.loading, onclick: () => changePage(state.pg + 1) }, '下一页')
      : null;
    return el('div', { class: 'pager' }, [
      prev,
      el('span', { class: 'page-info' }, `${state.pg} / ${state.pageCount}`),
      next,
    ].filter(Boolean));
  }

  // ---- 站点配置 / 分类导航 ----
  const PRIMARY = CATEGORIES[0].items;
  let site = {
    name: '趣影', subtitle: '高清影视 · 即搜即看', notice: '', footer: '',
    adsEnabled: true, carouselInterval: 5000, requireCard: false,
  };

  function primaryOf(t) {
    const s = String(t || '');
    if (!s) return '';
    if (PRIMARY.some((c) => String(c.t) === s)) return s;
    if (!/^\d{1,3}$/.test(s)) return '';
    for (const c of PRIMARY) {
      if (c.subs && c.subs.some((x) => x.t === Number(s))) return c.t;
    }
    return '';
  }

  // 一级分类 + 二级分类（电影→动作/喜剧/科幻…），切换后始终保留分类条。
  function categoryNav() {
    const active = primaryOf(state.t);
    const wrap = el('div', { class: 'cat-nav' });
    const tabs = el('div', { class: 'cat-tabs' });
    PRIMARY.forEach((c) => {
      const isActive = String(state.t) === String(c.t) || (active === c.t && c.t !== '');
      tabs.appendChild(el('button', {
        class: 'cat-tab' + (isActive ? ' active' : ''),
        style: c.color ? `--cat-color:${c.color}` : '',
        onclick: () => selectCategory(String(c.t)),
      }, c.name));
    });
    wrap.appendChild(tabs);
    const def = PRIMARY.find((c) => c.t === active);
    if (def && def.subs && def.subs.length) {
      const subs = el('div', { class: 'sub-tabs', style: `--cat-color:${def.color}` });
      subs.appendChild(el('button', {
        class: 'sub-tab' + (String(state.t) === String(def.t) ? ' active' : ''),
        onclick: () => selectCategory(String(def.t)),
      }, '全部'));
      def.subs.forEach((s) => {
        subs.appendChild(el('button', {
          class: 'sub-tab' + (Number(state.t) === s.t ? ' active' : ''),
          onclick: () => selectCategory(String(s.t)),
        }, s.name));
      });
      wrap.appendChild(subs);
    }
    return wrap;
  }

  function selectCategory(t) {
    state.t = t;
    state.pg = 1;
    state.year = '';
    const host = document.getElementById('catNavHost');
    if (host) {
      clear(host);
      host.appendChild(categoryNav());
      host.appendChild(yearPills());
      host.appendChild(rankPills());
    }
    const hint = document.getElementById('filterHint');
    if (hint) hint.textContent = filterSummary();
    loadList();
  }

  function categoryLabel(t) {
    const s = String(t || '');
    if (!s) return '全部';
    const rank = RANKS.find((r) => r.t === s);
    if (rank) return rank.name;
    const top = PRIMARY.find((c) => String(c.t) === s);
    if (top) return top.name;
    for (const c of PRIMARY) {
      const sub = c.subs && c.subs.find((x) => x.t === Number(s));
      if (sub) return `${c.name} · ${sub.name}`;
    }
    return '全部';
  }

  function filterSummary() {
    const parts = [];
    if (state.t) parts.push(categoryLabel(state.t));
    if (state.year) parts.push(YEARS.find((c) => c.y === state.year)?.name || state.year);
    return parts.length ? parts.join(' · ') : '热门推荐';
  }

  // ---- 首页轮播 ----
  function renderCarousel(host, items) {
    clear(host);
    if (!items.length) { host.classList.add('hidden'); return; }
    host.classList.remove('hidden');
    const wrap = el('section', { class: 'carousel', 'aria-roledescription': 'carousel' });
    const slides = [];
    const dots = el('div', { class: 'carousel-dots' });
    let current = 0;
    let timer = null;

    function show(i) {
      current = (i + items.length) % items.length;
      slides.forEach((s, idx) => s.classList.toggle('active', idx === current));
      [...dots.children].forEach((d, idx) => d.classList.toggle('active', idx === current));
    }
    function stop() { if (timer) { clearInterval(timer); timer = null; } }
    function start() {
      if (items.length < 2) return;
      stop();
      timer = setInterval(() => show(current + 1), Math.max(2000, Number(site.carouselInterval) || 5000));
    }

    items.forEach((item, i) => {
      const slide = el('div', { class: 'carousel-slide' + (i === 0 ? ' active' : '') });
      if (item.image) slide.style.backgroundImage = `url("${String(item.image).replace(/"/g, '%22')}")`;
      slide.appendChild(el('div', { class: 'carousel-shade' }));
      slide.appendChild(el('div', { class: 'carousel-body' }, [
        el('span', { class: 'carousel-tag' }, item.tag || '精选推荐'),
        el('h3', {}, item.title || ''),
        item.desc ? el('p', {}, item.desc) : null,
        (item.link || item.vodId) ? el('span', { class: 'carousel-more' }, item.link ? '查看详情 →' : '立即观看 →') : null,
      ].filter(Boolean)));
      slide.addEventListener('click', () => {
        if (item.vodId) openDetail(item.vodId);
        else if (item.link) {
          if (item.link.startsWith('/')) location.href = item.link;
          else window.open(item.link, '_blank', 'noopener');
        }
      });
      slides.push(slide);
      wrap.appendChild(slide);
      dots.appendChild(el('button', {
        class: 'carousel-dot' + (i === 0 ? ' active' : ''),
        'aria-label': `第 ${i + 1} 张`,
        onclick: (e) => { e.stopPropagation(); show(i); start(); },
      }));
    });

    wrap.appendChild(el('button', { class: 'carousel-arrow prev', 'aria-label': '上一张', onclick: (e) => { e.stopPropagation(); show(current - 1); start(); } }, '‹'));
    wrap.appendChild(el('button', { class: 'carousel-arrow next', 'aria-label': '下一张', onclick: (e) => { e.stopPropagation(); show(current + 1); start(); } }, '›'));
    dots.addEventListener('click', (e) => e.stopPropagation());
    wrap.appendChild(dots);
    wrap.addEventListener('mouseenter', stop);
    wrap.addEventListener('mouseleave', start);
    host.appendChild(wrap);
    start();
  }

  async function loadHero(host) {
    let items = [];
    if (site.adsEnabled) {
      try {
        const data = await api('/api/ads?slot=carousel');
        items = (data.list || []).slice(0, 5).map((ad) => ({
          title: ad.title, image: ad.image, link: ad.link, tag: '推广',
        }));
      } catch { /* 忽略广告失败 */ }
    }
    if (!items.length) {
      try {
        const data = await api('/api/vod/list?pg=1', { silent401: true });
        items = (data.list || []).slice(0, 5).map((v) => ({
          title: v.vod_name,
          desc: [v.type_name, v.vod_year, v.vod_area].filter(Boolean).join(' · '),
          image: v.vod_pic,
          vodId: v.vod_id,
          tag: '热播推荐',
        }));
      } catch { /* 忽略 */ }
    }
    if (!host.isConnected) return;
    renderCarousel(host, items);
  }

  // ---- 顶部导航广告（最多 5 条文字链接） ----
  async function loadNavAd() {
    const bar = document.getElementById('navAdBar');
    if (!bar || !site.adsEnabled) return;
    try {
      const data = await api('/api/ads?slot=nav');
      const items = (data.list || []).slice(0, 5);
      if (!items.length) return;
      bar.classList.remove('hidden');
      clear(bar);
      items.forEach((ad) => {
        const href = ad.link || '';
        bar.appendChild(el('a', {
          class: 'nav-ad',
          href: href || '#',
          target: /^https?:\/\//i.test(href) ? '_blank' : '_self',
          rel: 'noopener',
          title: ad.title || '推广',
          onclick: (e) => { if (!href) e.preventDefault(); },
        }, ad.title || '推广'));
      });
    } catch { /* 忽略 */ }
  }

  function yearPills() {
    const row = el('div', { class: 'pills year-pills' });
    YEARS.forEach((c) => {
      row.appendChild(el('button', {
        class: 'pill' + (state.year === c.y ? ' active' : ''),
        'data-year': c.y,
        onclick: () => setYear(c.y),
      }, c.name));
    });
    return el('div', { class: 'year-row' }, [row]);
  }

  // 榜单行：位于年份筛选下方，不是一级分类；再点一次可取消榜单回到全部。
  function rankPills() {
    const row = el('div', { class: 'pills rank-pills' });
    RANKS.forEach((r) => {
      row.appendChild(el('button', {
        class: 'pill' + (state.t === r.t ? ' active' : ''),
        'data-rank': r.t,
        onclick: () => selectCategory(state.t === r.t ? '' : r.t),
      }, r.name));
    });
    return el('div', { class: 'year-row rank-row' }, [row]);
  }

  function setYear(y) {
    state.year = y;
    state.pg = 1;
    document.querySelectorAll('.pill[data-year]').forEach((b) => b.classList.toggle('active', b.dataset.year === y));
    const hint = document.getElementById('filterHint');
    if (hint) hint.textContent = filterSummary();
    const wrap = document.getElementById('listWrap');
    if (wrap) loadListInto(wrap);
  }

  function portalSection(title, desc, more) {
    const head = el('div', { class: 'section-title portal-title' }, [
      el('h3', {}, title),
      desc ? el('span', { class: 'hint' }, desc) : null,
      more ? el('button', { class: 'portal-more', onclick: more.onclick }, more.text) : null,
    ].filter(Boolean));
    const grid = el('div', { class: 'portal-grid' });
    const wrap = el('section', { class: 'portal-section' }, [head, grid]);
    return { wrap, grid };
  }

  async function loadPortalSection(title, desc, params, more) {
    const host = document.getElementById('portalHost');
    if (!host) return;
    const { wrap, grid } = portalSection(title, desc, more);
    host.appendChild(wrap);
    try {
      const path = params && params.section
        ? `/api/vod/kan?section=${encodeURIComponent(params.section)}&limit=${encodeURIComponent(params.limit || 12)}`
        : `/api/vod/list?${new URLSearchParams({ pg: '1', ...params }).toString()}`;
      const data = await api(path, { silent401: true });
      const list = (Array.isArray(data.list) ? data.list : []).slice(0, 12);
      if (!list.length) { wrap.remove(); return; }
      clear(grid);
      list.forEach((it) => grid.appendChild(card(it)));
    } catch {
      wrap.remove();
    }
  }

  async function loadChannelPreview() {
    const host = document.getElementById('portalHost');
    if (!host) return;
    const wrap = el('section', { class: 'portal-section channel-preview' });
    host.appendChild(wrap);
    try {
      const data = await api('/api/vod/channels', { silent401: true });
      const list = (Array.isArray(data.list) ? data.list : []).slice(0, 8);
      if (!list.length) { wrap.remove(); return; }
      clear(wrap);
      wrap.appendChild(el('div', { class: 'section-title portal-title' }, [
        el('h3', {}, '创意专题'),
        el('span', { class: 'hint' }, '按主题整理好的片单空间'),
        el('button', { class: 'portal-more', onclick: () => setView('channels') }, '全部频道'),
      ]));
      const grid = el('div', { class: 'portal-grid channel-preview-grid' });
      list.forEach((c) => {
        grid.appendChild(el('div', { class: 'channel-card channel-mini', onclick: () => openChannel(c) }, [
          el('div', { class: 'channel-icon' }, c.icon || '🎬'),
          el('div', { class: 'channel-name' }, c.name),
          el('div', { class: 'channel-desc' }, c.desc || ''),
          el('div', { class: 'channel-more' }, '进入专题 →'),
        ]));
      });
      wrap.appendChild(grid);
    } catch {
      wrap.remove();
    }
  }

  // ---- 首页落地页 ----
  function homeHero() {
    const tvboxBase = `${location.origin}/api/vod/tvbox`;
    const cfgUrl = auth && auth.token ? `${tvboxBase}?token=${encodeURIComponent(auth.token)}` : tvboxBase;
    const shown = auth ? authPlaceholderText(cfgUrl) : `${tvboxBase}?token=你的账号令牌`;
    const copyBtn = el('button', {
      class: 'install-copy',
      onclick: async () => {
        try {
          await navigator.clipboard.writeText(cfgUrl);
          copyBtn.textContent = '已复制 ✓';
          setTimeout(() => { copyBtn.textContent = '复制'; }, 1600);
        } catch { copyBtn.textContent = '复制失败'; }
      },
    }, '复制');
    const searchInput = el('input', {
      type: 'text',
      placeholder: '搜电影、剧集、综艺、动漫…',
      onkeydown: (e) => { if (e.key === 'Enter') runHeroSearch(searchInput); },
    });
    return el('section', { class: 'landing' }, [
      el('div', { class: 'landing-hero' }, [
        el('span', { class: 'eyebrow' }, '公开片库聚合 · 即搜即看'),
        el('h1', {}, [
          el('span', { class: 'model' }, site.name || '趣影'),
          el('span', { class: 'claim' }, '好片，即搜即看'),
        ]),
        el('p', { class: 'lede' }, '聚合厂长资源与暴风影库的公开接口：电影、剧集、综艺、动漫、短剧与电视直播，一个入口全部直达。浏览器打开就能看，也能接入 TVBox / 影视仓。'),
        el('div', { class: 'hero-search' }, [
          searchInput,
          el('button', { class: 'btn btn-lg', onclick: () => runHeroSearch(searchInput) }, '搜索'),
        ]),
        el('div', { class: 'cta-row' }, [
          el('button', { class: 'btn btn-lg', onclick: () => document.getElementById('library')?.scrollIntoView({ behavior: 'smooth' }) }, '开始观影'),
          el('button', { class: 'btn btn-lg ghost', onclick: () => { if (auth) openAccountModal(); else openAuthModal('register'); } }, auth ? '我的账号' : '注册 / 登录'),
          el('button', { class: 'btn btn-lg ghost', onclick: () => setView('docs') }, 'API 文档'),
        ]),
        el('p', { class: 'landing-note' }, auth ? `已登录：${auth.username}` : '无需安装，浏览器直接播放；片库需要有效账号令牌。'),
        el('div', { class: 'install-stub' }, [
          el('div', { class: 'install-head' }, [
            el('span', {}, '用一条链接接入 TVBox / 影视仓'),
            el('span', {}, auth ? '已带账号令牌' : '登录后自动带上令牌'),
          ]),
          el('div', { class: 'install-cmd' }, [el('span', { class: 'prompt' }, '>'), el('code', {}, shown), copyBtn]),
        ]),
      ]),
    ]);
  }

  function runHeroSearch(input) {
    state.q = input.value.trim();
    if (state.q) setView('search');
  }

  function homeTileBand() {
    const tiles = [
      ['TVBox / 影视仓', '复制配置地址，粘贴到播放器的「配置地址」即可。'],
      ['MacCMS JSON', '兼容 /api.php/provide/vod，标准采集协议。'],
      ['M3U8 直链', '/play.m3u8 实时解析，短时有效、不入库。'],
      ['M3U 直播源', '/live.m3u 输出完整频道清单，可导入播放器。'],
      ['网页播放', '浏览器直接播放，自动切换可用线路。'],
      ['账号令牌', '?token=、X-Auth-Token 或 Bearer 均可携带。'],
    ];
    return el('section', { class: 'band' }, [
      el('div', { class: 'band-head' }, [
        el('div', {}, [
          el('h2', {}, '在你已有的播放器里使用它。'),
          el('p', {}, '本站输出标准 TVBox / MacCMS 兼容接口，不绑定客户端。'),
        ]),
        el('button', { class: 'btn ghost', onclick: () => setView('tvbox') }, '配置 TVBox'),
      ]),
      el('div', { class: 'tile-grid' }, tiles.map(([title, desc]) => el('div', { class: 'tile' }, [
        el('b', {}, title),
        el('small', {}, desc),
      ]))),
    ]);
  }

  function homeChapters() {
    const rows = [
      {
        no: '01', label: '片库',
        title: '两个片源，一个片库。',
        desc: '厂长资源为主源，暴风影库作元数据兜底；分类、年份、榜单与关键词搜索都走同一套接口。',
        items: ['电影 / 电视剧 / 综艺 / 动漫 / 短剧 / 体育', '分类、年份与「最新 / 最热 / 高分」榜单', '搜索结果与首页推荐同步更新'],
        code: 'GET /api/vod/list?t=1&pg=1\nGET /api/vod/search?wd=庆余年\nGET /api/vod/detail?ids=cz-12345',
      },
      {
        no: '02', label: '播放',
        title: '点开就播，不用等解析。',
        desc: '播放地址实时取自采集接口的直链 m3u8，浏览器多线路自动切换；服务端只做 302，不转存任何影片文件。',
        items: ['多播放线路，失败自动切换', '直链 m3u8，短时有效', '播放地址实时解析、不落库'],
        code: 'GET /play.m3u8?id=cz-12345&p=0\n→ 302 到上游 m3u8 地址',
      },
      {
        no: '03', label: '直播',
        title: '央视、卫视与地方台。',
        desc: '聚合多份公开 M3U 清单，同名频道自动合并多线路；快照缓存 24 小时并落库，冷启动也能快速返回。',
        items: ['央视 / 卫视 / 地方台 / 港澳台', '同名频道多线路合并', '可导出 M3U 导入任意播放器'],
        code: 'GET /live.m3u\nGET /api/live/channels?group=卫视&size=20',
      },
      {
        no: '04', label: '接入',
        title: '一行配置，处处可用。',
        desc: 'TVBox、影视仓等兼容 MacCMS 的播放器直接填配置地址；也可以按 API 文档自己接入。',
        items: ['TVBox 配置：/api/vod/tvbox', 'TVBox 用 ?token=，网页用登录 Cookie', '公开接口均返回 JSON'],
        code: 'GET /api/vod/tvbox?token=<账号令牌>\nGET /api.php/provide/vod?ac=list',
      },
    ];
    const wrap = el('section', { class: 'band chapters' }, [
      el('div', { class: 'band-head' }, [
        el('div', {}, [
          el('h2', {}, '从搜片到播放，四步之内。'),
          el('p', {}, '片库、播放、直播和接入，都在同一套接口上。'),
        ]),
      ]),
    ]);
    rows.forEach((row, i) => {
      wrap.appendChild(el('div', { class: 'chapter' + (i % 2 ? ' flip' : '') }, [
        el('div', { class: 'chapter-copy' }, [
          el('div', { class: 'lvl' }, [el('b', {}, row.no), row.label]),
          el('h2', {}, row.title),
          el('p', {}, row.desc),
          el('ul', {}, row.items.map((t) => el('li', {}, t))),
        ]),
        el('pre', { class: 'chapter-code' }, row.code),
      ]));
    });
    return wrap;
  }

  function homeFaq() {
    const items = [
      ['需要付费吗？', '片库与播放需要有效的账号令牌。注册需要一个激活码，按注册页提示填写即可，有效期以账号信息为准。'],
      ['怎么在 TVBox / 影视仓里使用？', '打开「TVBox」页面复制带令牌的配置地址，粘贴到播放器的配置地址栏，保存后即可加载趣影点播与直播源。'],
      ['支持哪些设备？', '任何能打开网页的浏览器都可以直接观看；电视与盒子可用 TVBox、影视仓等兼容 MacCMS 的播放器，直播还能导出 M3U 给任意播放器。'],
      ['播放不了怎么办？', '先切换其他播放线路重试；如果所有线路都失败，页面会提示「所有播放源暂不可用」，通常是上游临时故障，稍后再试。'],
      ['QQ 邮箱点验证链接被拦截？', '这是 QQ / 腾讯对外链的安全提示，不是站点故障。回到注册页直接输入邮件里的 6 位验证码即可完成验证。'],
      ['影片数据存在站内吗？', '不存。本站只聚合公开接口的元数据与播放源信息，不保存任何影片文件；海报按需走同源代理。'],
    ];
    return el('section', { class: 'band' }, [
      el('div', { class: 'band-head' }, [
        el('div', {}, [
          el('h2', {}, '常见问题。'),
          el('p', {}, '没找到答案？可以到 API 文档查看接口说明。'),
        ]),
        el('button', { class: 'btn ghost', onclick: () => setView('docs') }, '查看文档'),
      ]),
      el('div', { class: 'faq' }, items.map(([q, a]) => el('details', {}, [
        el('summary', {}, q),
        el('div', { class: 'faq-body' }, a),
      ]))),
    ]);
  }

  function homeCta() {
    return el('section', { class: 'cta-band' }, [
      el('h2', {}, '现在开始，找一部想看的。'),
      el('p', {}, '搜索片名，或直接进入片库按分类浏览。登录后即可解锁全部片库与直播。'),
      el('div', { class: 'cta-row center' }, [
        el('button', { class: 'btn btn-lg', onclick: () => document.getElementById('library')?.scrollIntoView({ behavior: 'smooth' }) }, '进入片库'),
        el('button', { class: 'btn btn-lg ghost', onclick: () => { if (auth) openAccountModal(); else openAuthModal('register'); } }, auth ? '我的账号' : '注册 / 登录'),
      ]),
    ]);
  }

  function renderHome() {
    clear(app);
    if (playbackFailed) app.appendChild(banner('err', '所有播放源暂不可用，已返回首页。'));
    if (site.notice) app.appendChild(banner('warn', site.notice));

    app.appendChild(homeHero());

    const heroHost = el('div', { id: 'heroCarousel', class: 'hero-carousel showcase' });
    app.appendChild(heroHost);
    loadHero(heroHost);

    app.appendChild(homeTileBand());

    const portalHost = el('div', { id: 'portalHost' });
    app.appendChild(portalHost);
    loadPortalSection('首页推荐', '同步更新的首页推荐片单', { section: 'home', limit: 12 });
    loadPortalSection('电视剧推荐', '热门电视剧推荐', { section: 'tv', limit: 12 });
    loadPortalSection('电影推荐', '热门电影推荐', { section: 'movie', limit: 12 });
    loadPortalSection('综艺推荐', '热门综艺推荐', { section: 'variety', limit: 12 });
    loadPortalSection('动漫推荐', '热门动漫推荐', { section: 'anime', limit: 12 });
    loadChannelPreview();

    app.appendChild(homeChapters());

    const library = el('section', { class: 'library', id: 'library' }, [
      el('div', { class: 'band-head' }, [
        el('div', {}, [
          el('h2', {}, '全部片库。'),
          el('p', {}, '按分类、年份或榜单筛选，也可以直接搜索。'),
        ]),
      ]),
      el('div', { class: 'search-strip' }, [
        el('div', { class: 'search-box' }, [
          el('input', {
            type: 'text',
            placeholder: '搜索影片名称，回车搜索…',
            id: 'heroSearch',
            onkeydown: (e) => {
              if (e.key !== 'Enter') return;
              state.q = e.target.value.trim();
              setView('search');
            },
          }),
          el('button', {
            class: 'btn',
            onclick: () => {
              state.q = document.getElementById('heroSearch').value.trim();
              setView('search');
            },
          }, '搜索'),
        ]),
      ]),
      el('div', { class: 'cat-panel' }, [
        el('div', { class: 'cat-panel-head' }, [
          el('span', { class: 'cat-panel-title' }, '筛选'),
          el('span', { class: 'filter-hint', id: 'filterHint' }, filterSummary()),
        ]),
        el('div', { id: 'catNavHost' }, [categoryNav(), yearPills(), rankPills()]),
      ]),
    ]);
    app.appendChild(library);
    const listWrap = el('div', { id: 'listWrap' });
    library.appendChild(listWrap);
    library.appendChild(el('div', { id: 'pagerHost' }));
    loadListInto(listWrap);

    app.appendChild(homeFaq());
    app.appendChild(homeCta());
  }

  async function loadListInto(wrap) {
    if (state.loading) return;
    state.loading = true;
    clear(wrap);
    wrap.appendChild(spinner('加载中…（上游较慢时约 5–10 秒）'));
    try {
      const yearParam = /^\d{4}$/.test(state.year) ? `&year=${state.year}` : '';
      const data = await api(`/api/vod/list?pg=${state.pg}${state.t ? '&t=' + encodeURIComponent(state.t) : ''}${yearParam}`, { silent401: true });
      state.list = Array.isArray(data.list) ? data.list : [];
      state.total = Number(data.total) || 0;
      state.pageCount = Number(data.pagecount) || 1;
      state.error = '';
      if (!state.list.length) {
        clear(wrap);
        wrap.appendChild(el('div', { class: 'empty' }, '该分类暂无内容，换个分类或年份试试'));
      } else {
        clear(wrap);
        wrap.appendChild(renderGrid());
      }
    } catch (e) {
      state.list = [];
      state.error = e.message;
      clear(wrap);
      if (e.code === 'AUTH_REQUIRED') {
        wrap.appendChild(el('div', { class: 'locked-panel' }, [
          el('p', {}, '登录后即可浏览全部片库与直播。'),
          el('button', { class: 'btn', onclick: () => openAuthModal('login') }, '登录 / 注册'),
        ]));
        return;
      }
      const box = el('div', {}, [banner('warn', `列表加载失败：${e.message}`)]);
      box.appendChild(el('div', { class: 'empty' }, [
        el('button', { class: 'btn', onclick: () => loadList() }, '重试'),
      ]));
      wrap.appendChild(box);
    } finally {
      state.loading = false;
      const pagerHost = document.getElementById('pagerHost');
      if (pagerHost) {
        clear(pagerHost);
        const pager = state.list.length ? renderPager() : null;
        if (pager) pagerHost.appendChild(pager);
      }
    }
  }

  function loadList() {
    const wrap = document.getElementById('listWrap');
    if (wrap) loadListInto(wrap);
    else renderHome();
  }

  function changePage(p) {
    if (state.loading || p < 1 || p > state.pageCount) return;
    state.pg = p;
    loadList();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function renderSearch() {
    clear(app);
    app.appendChild(el('section', { class: 'hero' }, [
      el('h2', {}, '搜索'),
      el('div', { class: 'search-box' }, [
        el('input', { type: 'text', id: 'searchInput', placeholder: '输入影片关键词…', value: state.q, onkeydown: (e) => { if (e.key === 'Enter') doSearch(); } }),
        el('button', { class: 'btn', onclick: doSearch }, '搜索'),
      ]),
    ]));
    const wrap = el('div', { id: 'searchWrap' });
    app.appendChild(wrap);
    if (state.q) doSearchInto(wrap);
    else wrap.appendChild(el('div', { class: 'empty' }, '输入关键词后回车或点击搜索'));
  }

  function doSearch() {
    state.q = document.getElementById('searchInput').value.trim();
    const wrap = document.getElementById('searchWrap');
    if (!wrap) return;
    if (!state.q) { clear(wrap); wrap.appendChild(el('div', { class: 'empty' }, '请输入关键词')); return; }
    doSearchInto(wrap);
  }

  async function doSearchInto(wrap) {
    if (state.searching) return;
    state.searching = true;
    clear(wrap);
    wrap.appendChild(spinner('搜索中…（上游较慢时约 5–10 秒）'));
    try {
      const data = await api(`/api/vod/search?wd=${encodeURIComponent(state.q)}`);
      const list = Array.isArray(data.list) ? data.list : [];
      clear(wrap);
      if (!list.length) { wrap.appendChild(el('div', { class: 'empty' }, `未找到与「${state.q}」相关的结果`)); return; }
      wrap.appendChild(el('div', { class: 'section-title' }, [el('h3', {}, `搜索结果（${list.length}）`)]));
      const grid = el('div', { class: 'grid' });
      list.forEach((it) => grid.appendChild(card(it)));
      wrap.appendChild(grid);
    } catch (e) {
      clear(wrap);
      const box = el('div', {}, [banner('warn', `搜索失败：${e.message}`)]);
      box.appendChild(el('div', { class: 'empty' }, [
        el('button', { class: 'btn', onclick: () => doSearch() }, '重试'),
      ]));
      wrap.appendChild(box);
    } finally {
      state.searching = false;
    }
  }

  // ---- 浏览历史（仅浏览器本地，供「猜你喜欢」使用） ----
  const HISTORY_KEY = 'qy_history';
  function historyIds(limit = 20) {
    try {
      const list = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
      return Array.isArray(list) ? list.slice(0, limit) : [];
    } catch { return []; }
  }
  function rememberHistory(id) {
    const key = String(id || '');
    if (!/^(?:\d{1,10}|4kcz-\d{1,8})$/.test(key)) return;
    try {
      const list = historyIds(20).filter((x) => x !== key);
      list.unshift(key);
      localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 20)));
    } catch { /* 隐私模式下写入失败可忽略 */ }
  }

  // ---- 创意频道 ----
  function renderChannels() {
    clear(app);
    app.appendChild(el('section', { class: 'hero' }, [
      el('h2', {}, '创意频道'),
      el('p', {}, '把好片整理成一个个可逛的主题空间：榜单、系列、演员与国漫，按规则精挑细选，点开就有方向。'),
    ]));
    const wrap = el('div', { id: 'channelWrap' });
    app.appendChild(wrap);
    wrap.appendChild(spinner());
    api('/api/vod/channels').then((data) => {
      clear(wrap);
      const grid = el('div', { class: 'channel-grid' });
      (Array.isArray(data.list) ? data.list : []).forEach((c) => {
        grid.appendChild(el('div', { class: 'channel-card', onclick: () => openChannel(c) }, [
          el('div', { class: 'channel-icon' }, c.icon || '🎬'),
          el('div', { class: 'channel-name' }, c.name),
          el('div', { class: 'channel-desc' }, c.desc || ''),
          el('div', { class: 'channel-more' }, '进入频道 →'),
        ]));
      });
      wrap.appendChild(grid);
    }).catch((e) => {
      clear(wrap);
      wrap.appendChild(banner('warn', `频道加载失败：${e.message}`));
    });
  }

  function openChannel(c, pg = 1) {
    clear(app);
    const hint = el('span', { class: 'filter-hint' });
    app.appendChild(el('div', { class: 'channel-detail-head' }, [
      el('button', { class: 'btn ghost', onclick: renderChannels }, '← 全部频道'),
      el('div', { class: 'channel-detail-title' }, [
        el('span', { class: 'channel-icon' }, c.icon || '🎬'),
        el('div', {}, [
          el('h2', {}, c.name),
          el('p', {}, c.desc || ''),
          hint,
        ]),
      ]),
    ]));
    const wrap = el('div', {});
    app.appendChild(wrap);
    loadChannelInto(c, pg, wrap, hint);
  }

  async function loadChannelInto(c, pg, wrap, hint) {
    clear(wrap);
    wrap.appendChild(spinner('频道片源加载中…（首次采集约 10–20 秒）'));
    try {
      const isGuess = c.id === 'guess';
      const opts = isGuess
        ? { method: 'POST', body: { seeds: historyIds(5), exclude: historyIds(20) } }
        : {};
      const data = await api(`/api/vod/channel?id=${encodeURIComponent(c.id)}&pg=${pg}`, opts);
      const list = Array.isArray(data.list) ? data.list : [];
      if (hint && isGuess) {
        hint.textContent = data.channel && data.channel.personalized
          ? '已根据你的浏览记录个性化推荐'
          : '暂无浏览记录，先为你推荐口碑榜；点开几部影片后再来看看';
      }
      clear(wrap);
      if (!list.length) {
        wrap.appendChild(el('div', { class: 'empty' }, '该频道暂无片源，稍后再来看看'));
        return;
      }
      const grid = el('div', { class: 'grid' });
      list.forEach((it) => grid.appendChild(card(it)));
      wrap.appendChild(grid);
      const page = Number(data.page) || 1;
      const pageCount = Number(data.pagecount) || 1;
      if (pageCount > 1) {
        wrap.appendChild(el('div', { class: 'pager' }, [
          page > 1 ? el('button', { class: 'btn ghost', onclick: () => openChannel(c, page - 1) }, '上一页') : null,
          el('span', { class: 'page-info' }, `${page} / ${pageCount}`),
          page < pageCount ? el('button', { class: 'btn ghost', onclick: () => openChannel(c, page + 1) }, '下一页') : null,
        ].filter(Boolean)));
      }
    } catch (e) {
      clear(wrap);
      wrap.appendChild(banner('warn', `频道加载失败：${e.message}`));
      wrap.appendChild(el('div', { class: 'empty' }, [
        el('button', { class: 'btn', onclick: () => openChannel(c, pg) }, '重试'),
      ]));
    }
  }

  // ---- detail modal ----
  function parsePlaySources(detail) {
    const from = String(detail.vod_play_from || '');
    const url = String(detail.vod_play_url || '');
    const sources = from.split(/\${3,}/).map((s) => s.trim()).filter(Boolean);
    const urls = url.split(/\${3,}/);
    return sources.map((name, i) => {
      const eps = (urls[i] || '').split('#').map((pair) => {
        const idx = pair.indexOf('$');
        if (idx < 0) return { name: pair || '播放', url: '' };
        return { name: pair.slice(0, idx) || '播放', url: pair.slice(idx + 1) };
      }).filter((ep) => ep.url);
      return { name: name || `趣影${['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'][i] || (i + 1)}线`, episodes: eps };
    }).filter((s) => s.episodes.length);
  }

  async function openDetail(vodId) {
    modal.classList.remove('hidden');
    clear(modalCard);
    modalCard.appendChild(spinner());
    try {
      const data = await api(`/api/vod/detail?ids=${encodeURIComponent(vodId)}`);
      const d = (Array.isArray(data.list) && data.list[0]) || data;
      renderModal(d);
      rememberHistory(vodId);
    } catch (e) {
      clear(modalCard);
      modalCard.appendChild(el('div', { style: 'padding:40px' }, [banner('err', `详情加载失败：${e.message}`)]));
    }
  }

  function renderModal(d) {
    clear(modalCard);
    const close = el('button', { class: 'modal-close', onclick: closeModal, 'aria-label': '关闭' }, '×');
    const head = el('div', { class: 'detail-head' });
    const poster = el('div', { class: 'detail-poster' });
    if (d.vod_pic) poster.style.backgroundImage = `url("${d.vod_pic}")`;
    const info = el('div', { class: 'detail-info' }, [
      el('h2', {}, d.vod_name || '未命名'),
      el('div', { class: 'detail-meta' }, [
        d.type_name ? el('span', {}, `类型：${d.type_name}`) : null,
        d.vod_year ? el('span', {}, String(d.vod_year)) : null,
        d.vod_area ? el('span', {}, `地区：${d.vod_area}`) : null,
        d.vod_remarks ? el('span', {}, `备注：${d.vod_remarks}`) : null,
      ].filter(Boolean)),
      el('div', { class: 'detail-desc' }, d.vod_content ? d.vod_content.replace(/<[^>]+>/g, '') : '暂无简介'),
    ]);
    head.appendChild(poster);
    head.appendChild(info);
    modalCard.appendChild(close);
    modalCard.appendChild(head);

    const sources = parsePlaySources(d);
    const playWrap = el('div', { class: 'play-sources' });
    if (!sources.length) {
      playWrap.appendChild(banner('warn', '暂无可解析的播放源'));
    } else {
      playWrap.appendChild(el('h4', {}, '播放源'));
      sources.forEach((s) => {
        const grp = el('div', { class: 'source-group' }, [el('div', { class: 'src-name' }, s.name)]);
        const eps = el('div', { class: 'episodes' });
        s.episodes.forEach((ep) => {
          // 网页播放走 /watch.m3u8（服务端改写清单+分片签名），不再 302 暴露上游地址；
          // TVBox / 客户端仍使用 detail 里的 /play.m3u8 直链。
          const watchUrl = ep.url.startsWith('/play.m3u8') ? ep.url.replace('/play.m3u8', '/watch.m3u8') : ep.url;
          eps.appendChild(el('span', { class: 'ep', title: watchUrl, onclick: () => window.open(watchUrl, '_blank', 'noopener') }, ep.name));
        });
        grp.appendChild(eps);
        playWrap.appendChild(grp);
      });
    }
    modalCard.appendChild(playWrap);
  }

  function closeModal() { modal.classList.add('hidden'); }

  // ---- 登录 / 注册 / 账号面板 ----
  function authField(label, input) {
    return el('label', { class: 'auth-field' }, [el('span', {}, label), input]);
  }

  function openAuthModal(mode = 'login') {
    modal.classList.remove('hidden');
    let tab = mode === 'register' ? 'register' : 'login';
    const err = el('p', { class: 'auth-error' });

    const build = () => {
      clear(modalCard);
      const tabs = el('div', { class: 'auth-tabs' }, [
        el('button', { type: 'button', class: `auth-tab${tab === 'login' ? ' active' : ''}`, onclick: () => { tab = 'login'; build(); } }, '登录'),
        el('button', { type: 'button', class: `auth-tab${tab === 'register' ? ' active' : ''}`, onclick: () => { tab = 'register'; build(); } }, '注册 / 激活'),
      ]);
      const username = el('input', { autocomplete: 'username', placeholder: '3-20 位字母、数字或下划线', maxlength: '20' });
      const password = el('input', {
        type: 'password',
        autocomplete: tab === 'login' ? 'current-password' : 'new-password',
        placeholder: '至少 6 位',
        maxlength: '72',
      });
      const children = [el('h3', { class: 'auth-title' }, '趣影账号'), tabs, authField('用户名', username), authField('密码', password)];
      let confirm = null;
      let email = null;
      let code = null;
      if (tab === 'register') {
        confirm = el('input', { type: 'password', autocomplete: 'new-password', placeholder: '再次输入密码', maxlength: '72' });
        email = el('input', { type: 'email', autocomplete: 'email', placeholder: '用于接收验证邮件', maxlength: '120' });
        code = el('input', { placeholder: 'QY-XXXX-XXXX-XXXX（激活码）', maxlength: '64' });
        children.push(authField('确认密码', confirm), authField('邮箱', email), authField('激活码', code));
        children.push(el('p', { class: 'auth-hint' }, '注册后需完成邮箱验证才能登录；激活码由站长提供，0 天为永久。'));
      }
      const submit = el('button', { class: 'btn auth-submit', type: 'submit' }, tab === 'login' ? '登录' : '注册并发送验证');
      children.push(submit, err);
      if (oauthConfig.google || oauthConfig.github) {
        children.push(el('div', { class: 'auth-divider' }, '或使用第三方账号'));
        const row = el('div', { class: 'oauth-row' });
        if (oauthConfig.google) {
          row.appendChild(el('a', { class: 'oauth-btn', href: '/api/auth/oauth/google/start' }, [
            el('span', { class: 'oauth-mark' }, 'G'), 'Google',
          ]));
        }
        if (oauthConfig.github) {
          row.appendChild(el('a', { class: 'oauth-btn', href: '/api/auth/oauth/github/start' }, [
            el('span', { class: 'oauth-mark' }, 'GH'), 'GitHub',
          ]));
        }
        children.push(row);
      }
      const form = el('form', { class: 'auth-form' }, children);
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        err.textContent = '';
        submit.disabled = true;
        try {
          let data;
          if (tab === 'register') {
            if (!code.value.trim()) throw new Error('请输入激活码');
            if (!email.value.trim()) throw new Error('请输入邮箱');
            if (password.value !== confirm.value) throw new Error('两次输入的密码不一致');
            data = await api('/api/auth/register', {
              method: 'POST',
              body: {
                username: username.value.trim(),
                password: password.value,
                email: email.value.trim(),
                code: code.value.trim(),
              },
            });
            if (data.needsVerification) {
              openVerifyModal(data.email || email.value.trim(), data.devCode || '');
              return;
            }
          } else {
            data = await api('/api/auth/login', {
              method: 'POST',
              body: { username: username.value.trim(), password: password.value },
            });
          }
          auth = { ...data.account, token: data.token };
          updateAuthButton();
          closeModal();
          if (state.view === 'tvbox') renderTvbox();
          else if (state.view === 'home') renderHome();
        } catch (error) {
          if (error.code === 'EMAIL_UNVERIFIED') {
            openVerifyModal(error.email || (email && email.value.trim()) || '');
            return;
          }
          err.textContent = error.message;
        } finally {
          submit.disabled = false;
        }
      });
      modalCard.appendChild(el('button', { class: 'modal-close', type: 'button', 'aria-label': '关闭', onclick: closeModal }, '×'));
      modalCard.appendChild(form);
      setTimeout(() => username.focus(), 30);
    };
    build();
  }

  function openAccountModal() {
    if (!auth) { openAuthModal('login'); return; }
    modal.classList.remove('hidden');
    clear(modalCard);
    const statusText = auth.status === 'active' ? '正常' : '已停用';
    const expiryText = auth.permanent
      ? '永久有效'
      : auth.expiresAt
        ? `${new Date(auth.expiresAt).toLocaleString()}（剩 ${auth.daysLeft} 天）`
        : '未激活';
    const renew = el('input', { placeholder: '输入新激活码续期', maxlength: '64' });
    const err = el('p', { class: 'auth-error' });
    const cfgUrl = `${location.origin}/api/vod/tvbox?token=${encodeURIComponent(auth.token)}`;
    modalCard.appendChild(el('button', { class: 'modal-close', type: 'button', 'aria-label': '关闭', onclick: closeModal }, '×'));
    modalCard.appendChild(el('div', { class: 'auth-form' }, [
      el('h3', { class: 'auth-title' }, `账号：${auth.username}`),
      el('p', { class: 'auth-hint' }, `状态：${statusText} · 有效期：${expiryText}`),
      authField('TVBox 配置地址', el('code', { class: 'auth-token' }, authPlaceholderText(cfgUrl))),
      el('div', { class: 'actions' }, [
        el('button', {
          class: 'btn small',
          type: 'button',
          onclick: async () => {
            try { await navigator.clipboard.writeText(cfgUrl); } catch { /* 忽略剪贴板失败 */ }
          },
        }, '复制配置地址'),
      ]),
      el('hr'),
      authField('续期', renew),
      err,
      el('div', { class: 'actions' }, [
        el('button', {
          class: 'btn small',
          type: 'button',
          onclick: async () => {
            err.textContent = '';
            try {
              const data = await api('/api/auth/renew', { method: 'POST', body: { code: renew.value.trim() } });
              auth = { ...data.account, token: auth.token };
              openAccountModal();
              if (state.view === 'tvbox') renderTvbox();
            } catch (error) {
              err.textContent = error.message;
            }
          },
        }, '续期'),
        el('button', {
          class: 'btn small ghost',
          type: 'button',
          onclick: async () => {
            try { await api('/api/auth/logout', { method: 'POST', body: {} }); } catch { /* 忽略 */ }
            auth = null;
            updateAuthButton();
            closeModal();
            if (state.view === 'tvbox') renderTvbox();
            if (state.view === 'home') renderHome();
          },
        }, '退出登录'),
      ]),
    ]));
  }
  // 邮箱验证：输入邮件里的 6 位验证码，或点击邮件链接完成验证。
  function openVerifyModal(email, devCode = '') {
    modal.classList.remove('hidden');
    clear(modalCard);
    const target = email || '';
    const code = el('input', { placeholder: '6 位验证码', maxlength: '6', inputmode: 'numeric', autocomplete: 'one-time-code' });
    if (devCode) code.value = devCode;
    const err = el('p', { class: 'auth-error' });
    const hint = el('p', { class: 'auth-hint' },
      `验证邮件已发送至 ${target || '你的邮箱'}，30 分钟内有效；也可直接点击邮件里的一键验证链接。`);
    if (devCode) hint.textContent += `（开发模式验证码：${devCode}）`;
    const submit = el('button', { class: 'btn auth-submit', type: 'submit' }, '验证并登录');
    const resend = el('button', { class: 'btn small ghost', type: 'button' }, '重新发送验证邮件');
    const form = el('form', { class: 'auth-form' }, [
      el('h3', { class: 'auth-title' }, '验证邮箱'),
      authField('邮箱', el('code', { class: 'auth-token' }, target || '未提供邮箱')),
      authField('验证码', code),
      hint,
      submit,
      resend,
      err,
    ]);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      err.textContent = '';
      submit.disabled = true;
      try {
        const data = await api('/api/auth/verify-email', { method: 'POST', body: { email: target, code: code.value.trim() } });
        auth = { ...data.account, token: data.token };
        updateAuthButton();
        closeModal();
        flash('邮箱验证成功，已登录');
        if (state.view === 'tvbox') renderTvbox();
        else if (state.view === 'home') renderHome();
      } catch (error) {
        err.textContent = error.message;
      } finally {
        submit.disabled = false;
      }
    });
    resend.addEventListener('click', async () => {
      err.textContent = '';
      resend.disabled = true;
      try {
        const data = await api('/api/auth/resend-verification', { method: 'POST', body: { email: target } });
        if (data.devCode) {
          code.value = data.devCode;
          hint.textContent = `验证邮件已重新发送（开发模式验证码：${data.devCode}）。`;
        } else {
          hint.textContent = '验证邮件已重新发送，请查收（也请检查垃圾邮件箱）。';
        }
      } catch (error) {
        err.textContent = error.message;
      } finally {
        resend.disabled = false;
      }
    });
    modalCard.appendChild(el('button', { class: 'modal-close', type: 'button', 'aria-label': '关闭', onclick: closeModal }, '×'));
    modalCard.appendChild(form);
    setTimeout(() => code.focus(), 30);
  }

  modal.addEventListener('click', (e) => { if (e.target.dataset.close !== undefined) closeModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

  // ---- 电视直播：多源频道、HLS 播放与线路自动切换 ----
  const liveState = {
    group: '', wd: '', pg: 1, size: 60, pagecount: 1, total: 0, totalAll: 0,
    groups: [], channels: [], current: null, lineIndex: 0,
    hls: null, retryTimer: null, watchdog: null, videoCheck: null, stallTimer: null, hlsRetry: 0, failNoted: false, token: 0, request: 0,
    health: new Map(), // channel.id → 首线路是否可用（会话内缓存，避免翻页重复探测）
  };
  // 冷启动占位：服务端首次采集还没完成时会回 collecting，前端自动轮询，直到拿到真实数据。
  let liveWarmTimer = null;
  let liveWarmTries = 0;
  let hlsLoader = null;

  function liveStatus(text) {
    const node = document.getElementById('liveStatus');
    if (node) node.textContent = text;
  }

  function stopLivePlayback() {
    liveState.token += 1;
    clearTimeout(liveState.retryTimer);
    clearTimeout(liveState.watchdog);
    clearTimeout(liveState.videoCheck);
    clearTimeout(liveState.stallTimer);
    liveState.videoCheck = null;
    liveState.stallTimer = null;
    liveState.hlsRetry = 0;
    liveState.retryTimer = null;
    liveState.watchdog = null;
    if (liveState.hls) {
      try { liveState.hls.destroy(); } catch {}
      liveState.hls = null;
    }
    const video = document.getElementById('liveVideo');
    if (video) {
      video.onerror = null;
      video.onplaying = null;
      video.onloadedmetadata = null;
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
  }

  function ensureHls() {
    if (window.Hls) return Promise.resolve(window.Hls);
    if (hlsLoader) return hlsLoader;
    hlsLoader = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      const timer = setTimeout(() => { script.remove(); reject(new Error('播放器组件加载超时')); }, 15000);
      script.src = 'https://cdn.jsdelivr.net/npm/hls.js@1.5.20/dist/hls.min.js';
      script.onload = () => { clearTimeout(timer); window.Hls ? resolve(window.Hls) : reject(new Error('播放器组件不可用')); };
      script.onerror = () => { clearTimeout(timer); script.remove(); reject(new Error('播放器组件加载失败')); };
      document.head.appendChild(script);
    });
    return hlsLoader;
  }

  // 判断浏览器能否解码某个视频编码。IPTV 里常见 H.265/10bit H.264，浏览器只解出音轨时
  // 表现为「有声音没画面」并卡在加载框，所以播放前先按 CODECS 预检。
  function videoCodecSupported(codec) {
    if (!codec || !window.MediaSource || typeof window.MediaSource.isTypeSupported !== 'function') return true;
    try { return window.MediaSource.isTypeSupported(`video/mp4;codecs="${codec}"`); } catch { return true; }
  }

  function levelVideoCodec(level) {
    const attrs = (level && level.attrs) || {};
    const declared = String(attrs.CODECS || '').split(',').map((c) => c.trim())
      .find((c) => /^(avc|hvc|hev|vp0?8|vp0?9|av01|mp4v)/i.test(c));
    return String((level && level.videoCodec) || declared || '').toLowerCase();
  }

  function updateLiveActive() {
    document.querySelectorAll('.live-channel').forEach((node) => {
      node.classList.toggle('active', Boolean(liveState.current) && node.dataset.id === liveState.current.id);
    });
    document.querySelectorAll('.live-line').forEach((node) => {
      node.classList.toggle('active', Number(node.dataset.line) === liveState.lineIndex);
    });
  }

  function failLiveLine(channel, index, token, message) {
    if (token !== liveState.token || liveState.retryTimer) return;
    clearTimeout(liveState.watchdog);
    if (!liveState.failNoted) {
      liveState.failNoted = true;
      const failed = channel.lines[index];
      noteLiveHealth(failed && failed.url, false);
    }
    const next = index + 1;
    if (next < channel.lines.length) {
      liveStatus(`${message}，即将切换线路 ${next + 1}…`);
      liveState.retryTimer = setTimeout(() => {
        liveState.retryTimer = null;
        loadLiveLine(channel, next);
      }, 800);
    } else {
      liveStatus(`全部线路暂不可用（${message}）。可稍后重试或选择其他频道。`);
    }
  }

  // HTTPS 页面上把 HTTP 直播清单包一层同源代理，避免浏览器混合内容拦截。
  function liveProxy(origUrl) {
    if (!origUrl) return '';
    // m3u8 清单走代理改写分片 URL；非 m3u8 直连
    if (/\.m3u8(?:[?#]|$)/i.test(origUrl)) return `/live-proxy.m3u8?url=${encodeURIComponent(origUrl)}`;
    return origUrl;
  }

  // 「有声音没画面」兜底：清单没写 CODECS 时预检无从判断，播放 8 秒后仍拿不到视频尺寸
  // （但数据已能正常播放）就判定视频轨不可解码，自动切下一条线路。
  function watchLiveFrames(video, channel, index, token) {
    clearTimeout(liveState.videoCheck);
    liveState.videoCheck = setTimeout(() => {
      if (token !== liveState.token || liveState.lineIndex !== index) return;
      if (video.videoWidth > 0 || video.readyState < 2) return;
      failLiveLine(channel, index, token, '只有声音没有画面（视频编码可能不被支持）');
    }, 8000);
  }

  async function loadLiveLine(channel, index) {
    if (!channel || !channel.lines[index]) return;
    stopLivePlayback();
    const token = liveState.token;
    liveState.current = channel;
    liveState.lineIndex = index;
    liveState.hlsRetry = 0;
    liveState.failNoted = false;
    updateLiveActive();
    const line = channel.lines[index];
    const video = document.getElementById('liveVideo');
    if (!video) return;
    const empty = document.getElementById('livePlayerEmpty');
    if (empty) empty.classList.add('hidden');
    const secure = location.protocol === 'https:';
    const url = secure && line.url.startsWith('http:') ? liveProxy(line.url) : line.url;
    const viaProxy = secure && line.url.startsWith('http:');
    liveStatus(`正在连接线路 ${index + 1} · ${line.source || '直播源'}${viaProxy ? '（HTTPS 代理）' : ''}…`);
    liveState.watchdog = setTimeout(() => failLiveLine(channel, index, token, '连接超时'), 15000);
    video.onplaying = () => {
      if (token !== liveState.token) return;
      clearTimeout(liveState.watchdog);
      clearTimeout(liveState.stallTimer);
      noteLiveHealth(line.url, true);
      liveStatus(`正在播放 · 线路 ${index + 1} · ${line.source || '直播源'}${video.muted ? '（默认静音，可手动取消）' : ''}`);
      watchLiveFrames(video, channel, index, token);
    };
    video.onloadedmetadata = () => {
      if (token !== liveState.token) return;
      clearTimeout(liveState.watchdog);
    };
    video.onerror = () => failLiveLine(channel, index, token, '播放失败');

    // 卡顿自愈：直播流抖动时先跳到直播边缘并重新拉流，10 秒仍无进展才换线路，
    // 避免一有网络波动就整条线路重连（hls.js 官方推荐的 recover 思路）。
    const armLiveStall = () => {
      if (token !== liveState.token) return;
      clearTimeout(liveState.stallTimer);
      liveState.stallTimer = setTimeout(() => {
        if (token !== liveState.token || liveState.lineIndex !== index) return;
        if (video.paused || video.ended || video.readyState >= 3) return;
        try {
          const seekable = video.seekable;
          if (seekable && seekable.length) video.currentTime = Math.max(seekable.end(seekable.length - 1), 0);
        } catch { /* Safari 在极端情况下会抛 InvalidStateError，忽略 */ }
        try { if (liveState.hls) liveState.hls.startLoad(); } catch { /* 已销毁时忽略 */ }
        liveStatus(`线路 ${index + 1} 画面卡顿，正在恢复到直播最新位置…`);
        clearTimeout(liveState.stallTimer);
        liveState.stallTimer = setTimeout(() => {
          if (token !== liveState.token || liveState.lineIndex !== index) return;
          if (video.paused || video.readyState >= 2) return;
          failLiveLine(channel, index, token, '画面长时间卡住');
        }, 10000);
      }, 10000);
    };
    video.onwaiting = armLiveStall;
    video.onstalled = armLiveStall;

    if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = url;
      video.play().catch(() => liveStatus('线路已加载，点击播放器开始播放'));
      return;
    }
    try {
      const Hls = await ensureHls();
      if (token !== liveState.token) return;
      if (!Hls.isSupported()) {
        failLiveLine(channel, index, token, '当前浏览器不支持 HLS');
        return;
      }
      const hls = new window.Hls({
        // 参考 hls.js 官方配置建议：直播延迟以 3 个目标时长为准，最多容忍 10 个；
        // 关掉低延迟模式（IPTV 不做 LL-HLS），缓冲上限控制内存，按播放器尺寸选档省带宽。
        lowLatencyMode: false,
        liveSyncDurationCount: 3,
        liveMaxLatencyDurationCount: 10,
        maxBufferLength: 20,
        backBufferLength: 30,
        capLevelToPlayerSize: true,
        manifestLoadingTimeOut: 12000,
        levelLoadingTimeOut: 12000,
        fragLoadingTimeOut: 15000,
        manifestLoadingMaxRetry: 2,
        levelLoadingMaxRetry: 4,
        fragLoadingMaxRetry: 6,
      });
      liveState.hls = hls;
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (token !== liveState.token) return;
        // 按清单里的 CODECS 预检：解不了的视频编码（典型是 H.265）只会出声音，不会出画面。
        // 整条线路都不支持就切下一条；混合编码则锁定到可解码的档位，避免 ABR 切过去又没画面。
        const levels = Array.isArray(hls.levels) ? hls.levels : [];
        const visual = levels
          .map((level, levelIndex) => ({ level, levelIndex }))
          .filter(({ level }) => levelVideoCodec(level) || (level.attrs && level.attrs.RESOLUTION));
        if (levels.length && !visual.length) {
          failLiveLine(channel, index, token, '该线路只有音频轨');
          return;
        }
        const playable = visual.filter(({ level }) => videoCodecSupported(levelVideoCodec(level)));
        if (visual.length && !playable.length) {
          const codec = levelVideoCodec(visual[0].level);
          failLiveLine(channel, index, token, /^(hvc|hev)/.test(codec) ? 'H.265 编码，当前浏览器不支持' : '视频编码当前浏览器不支持');
          return;
        }
        if (playable.length < visual.length) {
          hls.currentLevel = playable[0].levelIndex;
          liveStatus(`已避开当前设备无法解码的编码，播放线路 ${index + 1}`);
        }
        video.play().catch(() => liveStatus('线路已加载，点击播放器开始播放'));
      });
      hls.on(Hls.Events.ERROR, (event, data) => {
        if (!data || !data.fatal || token !== liveState.token) return;
        // 官方错误恢复策略：网络错误先 startLoad 重连、媒体错误先 recoverMediaError，
        // 各给 2 次机会；仍失败才判定该线路不可用并切换，避免一次抖动就丢弃可用线路。
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && liveState.hlsRetry < 2) {
          liveState.hlsRetry += 1;
          liveStatus(`线路 ${index + 1} 网络抖动，正在重连（第 ${liveState.hlsRetry} 次）…`);
          hls.startLoad();
          return;
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && liveState.hlsRetry < 2) {
          liveState.hlsRetry += 1;
          liveStatus(`线路 ${index + 1} 解码异常，正在恢复…`);
          hls.recoverMediaError();
          return;
        }
        failLiveLine(channel, index, token, data.details === 'bufferAppendError' ? '该线路画面编码不受支持' : '直播流连接失败');
      });
      hls.loadSource(url);
      hls.attachMedia(video);
    } catch (error) {
      failLiveLine(channel, index, token, error.message || '播放器初始化失败');
    }
  }

  // 在 HTTPS 页面上优先选 HTTPS 线路，避免浏览器混合内容拦截触发第一次播放失败；
  // HTTP 页面则按清单顺序直接走第一条，减少无意义的切换等待。
  function preferredLiveLine(channel) {
    const lines = channel.lines || [];
    if (location.protocol !== 'https:') return 0;
    const firstHttps = lines.findIndex((line) => /^https:/i.test(line.url));
    return firstHttps >= 0 ? firstHttps : 0;
  }

  // ---- 线路健康分 ----
  // 参考播放器「源站健康度」思路：成功 +1，失败 -2，10 分钟内失败过再扣 3 分。
  // 结果存 localStorage（按设备生效，不写服务端，播放地址仍然不入库）；排序时健康线路优先，
  // 避免每次都先撞已知坏线路，把重试机会留给可能可用的备选。
  const LIVE_HEALTH_KEY = 'qy-live-health';
  function readLiveHealth() {
    try { return JSON.parse(localStorage.getItem(LIVE_HEALTH_KEY) || '{}') || {}; } catch { return {}; }
  }
  function noteLiveHealth(url, ok) {
    if (!url) return;
    const table = readLiveHealth();
    const row = table[url] || { s: 0, f: 0, t: 0 };
    if (ok) { row.s = Math.min((row.s || 0) + 1, 20); row.f = Math.max((row.f || 0) - 1, 0); }
    else { row.f = Math.min((row.f || 0) + 1, 20); row.t = Date.now(); }
    table[url] = row;
    const urls = Object.keys(table);
    if (urls.length > 400) {
      urls.sort((a, b) => (table[a].t || 0) - (table[b].t || 0))
        .slice(0, urls.length - 400)
        .forEach((old) => { delete table[old]; });
    }
    try { localStorage.setItem(LIVE_HEALTH_KEY, JSON.stringify(table)); } catch { /* 隐私模式配额不足时忽略 */ }
  }
  function liveLineScore(url) {
    const row = readLiveHealth()[url];
    if (!row) return 0;
    let score = (row.s || 0) - (row.f || 0) * 2;
    if (row.f > 0 && Date.now() - (row.t || 0) < 10 * 60 * 1000) score -= 3;
    return score;
  }

  // 播放前探活：经同源代理拉清单头部，确认返回 #EXTM3U 才算可用。
  // 代理端点 http/https 上游都支持，顺带规避 CORS 与 HTTPS 混合内容拦截。
  async function probeLiveUrl(url, timeout = 4000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const res = await fetch(`/live-proxy.m3u8?url=${encodeURIComponent(url)}`, { signal: controller.signal, cache: 'no-store' });
      if (!res.ok) return false;
      const head = (await res.text()).slice(0, 128).replace(/^\uFEFF/, '').trimStart();
      return head.startsWith('#EXTM3U');
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  // 并行探测候选线路（最多 5 条），按历史健康分排序，HTTPS 线路在分数相同时优先，
  // 返回第一条探测可用的；全死返回 -1。全量探测是为了避免"全线路已死"的频道逐条等 watchdog 超时。
  async function pickPlayableLine(channel, token) {
    const lines = channel.lines || [];
    if (!lines.length) return -1;
    const start = preferredLiveLine(channel);
    const order = lines
      .map((_, i) => i)
      .sort((a, b) => (liveLineScore(lines[b].url) - liveLineScore(lines[a].url))
        || (a === start ? -1 : b === start ? 1 : a - b))
      .slice(0, 5);
    liveStatus('正在检测可用线路…');
    const results = await Promise.all(order.map((i) => probeLiveUrl(lines[i].url, 5000)));
    if (token !== liveState.token) return -1;
    const healthy = order.find((_, k) => results[k]);
    return healthy === undefined ? -1 : healthy;
  }

  async function startLivePlayback(channel) {
    if (!channel) return;
    stopLivePlayback();
    const token = liveState.token;
    const index = await pickPlayableLine(channel, token);
    if (token !== liveState.token) return;
    if (index < 0) {
      // 全线路实测不可用：直接提示，不再进入播放器空转等待
      const empty = document.getElementById('livePlayerEmpty');
      if (empty) empty.classList.remove('hidden');
      liveState.lineIndex = -1;
      updateLiveActive();
      liveStatus('该频道全部线路暂不可用，请换一个频道或稍后重试。');
      return;
    }
    liveState.lineIndex = index;
    updateLiveActive();
    loadLiveLine(channel, index);
  }

  // 频道列表健康度：分批探测每条频道首线路，失效的在列表项上标「疑似失效」。
  // 结果按 channel.id 缓存在 liveState.health，翻页/切分组不重复探测。
  async function markLiveHealth(channels, request) {
    const todo = (channels || []).filter(
      (c) => c.lines && c.lines.length && !liveState.health.has(c.id),
    );
    if (!todo.length) { applyLiveHealthMarks(); return; }
    let cursor = 0;
    const worker = async () => {
      while (cursor < todo.length) {
        if (request !== liveState.request) return;
        const channel = todo[cursor];
        cursor += 1;
        // 并行探测该频道全部线路（最多 5 条），任一可用即视为可用；
        // 避免"首两条死、第三条活"的频道被误标失效。
        const probes = await Promise.all(
          channel.lines.slice(0, 5).map((line) => probeLiveUrl(line.url, 5000)),
        );
        if (request !== liveState.request) return;
        liveState.health.set(channel.id, probes.some(Boolean));
        // 边探边标，用户能逐步看到失效标记，而不是等整页探完
        if (request === liveState.request) applyLiveHealthMarks();
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    if (request === liveState.request) applyLiveHealthMarks();
  }

  // 把健康度结果落到列表 DOM：失效加 .dead 和「疑似失效」角标，恢复的移除角标。
  function applyLiveHealthMarks() {
    let deadCount = 0;
    document.querySelectorAll('.live-channel[data-id]').forEach((node) => {
      const alive = liveState.health.get(node.dataset.id);
      const dead = alive === false;
      if (dead) deadCount += 1;
      node.classList.toggle('dead', dead);
      let badge = node.querySelector('.live-health');
      if (dead) {
        if (!badge) {
          badge = el('span', { class: 'live-health', title: '首条线路探测未通过，可能已失效' }, '疑似失效');
          node.appendChild(badge);
        }
      } else if (badge) {
        badge.remove();
      }
    });
    // 列表头部同步显示失效数量，方便一眼判断本页质量
    const count = document.getElementById('liveCount');
    if (count && liveState.total) {
      count.textContent = `${liveState.total} 个频道` + (deadCount ? ` · 本页 ${deadCount} 个疑似失效` : '');
    }
  }

  function selectLiveChannel(channel) {
    if (!channel) return;
    liveState.current = channel;
    const name = document.getElementById('liveChannelName');
    const badge = document.getElementById('liveGroupBadge');
    if (name) name.textContent = channel.name;
    if (badge) badge.textContent = channel.group || '直播';
    const lines = document.getElementById('liveLines');
    if (lines) {
      clear(lines);
      channel.lines.forEach((line, index) => {
        const secure = /^https:/i.test(line.url);
        lines.appendChild(el('button', {
          class: `live-line${secure ? ' secure' : ''}`, 'data-line': index, title: line.url,
          onclick: () => loadLiveLine(channel, index),
        }, `线路 ${index + 1}${secure ? ' 🔒' : ''} · ${line.source || '直播源'}`));
      });
    }
    startLivePlayback(channel);
    if (window.innerWidth < 900) {
      const panel = document.getElementById('livePlayerPanel');
      if (panel) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function renderLiveGroupTabs() {
    const host = document.getElementById('liveGroups');
    if (!host) return;
    clear(host);
    const items = [{ id: '', name: '全部', count: liveState.totalAll }, ...liveState.groups];
    items.forEach((group) => {
      host.appendChild(el('button', {
        class: `pill${liveState.group === group.id ? ' active' : ''}`,
        onclick: () => { liveState.group = group.id; liveState.pg = 1; renderLiveGroupTabs(); loadLiveChannels(); },
      }, `${group.name} ${group.count}`));
    });
  }

  async function loadLiveGroups() {
    const data = await api(`/api/live/groups?t=${Date.now()}`);
    const meta = document.getElementById('liveMeta');
    if (data.collecting) {
      // 服务端冷启动还在采源：先给提示，几秒后自动重试，避免用户看到 504 或空列表。
      liveState.groups = [];
      liveState.totalAll = 0;
      renderLiveGroupTabs();
      if (meta) meta.textContent = '直播源首次采集中，稍候自动重试…';
      if (liveWarmTries < 10) {
        liveWarmTries += 1;
        clearTimeout(liveWarmTimer);
        liveWarmTimer = setTimeout(() => {
          loadLiveGroups().then(loadLiveChannels).catch(() => {});
        }, 5000);
      } else if (meta) {
        meta.textContent = '直播源仍在采集中，请稍后手动刷新';
      }
      return;
    }
    liveWarmTries = 0;
    clearTimeout(liveWarmTimer);
    liveWarmTimer = null;
    liveState.groups = Array.isArray(data.groups) ? data.groups : [];
    liveState.totalAll = Number(data.total) || 0;
    renderLiveGroupTabs();
    if (meta) {
      const okSources = (data.sources || []).filter((source) => source.ok).length;
      const time = data.updatedAt ? new Date(data.updatedAt).toLocaleString('zh-CN', { hour12: false }) : '';
      meta.textContent = `${liveState.totalAll} 个频道 · ${okSources}/${(data.sources || []).length} 个清单源正常${time ? ` · 更新于 ${time}` : ''}${data.stale ? ' · 当前为故障兜底快照' : ''}`;
    }
  }

  async function loadLiveChannels() {
    const request = ++liveState.request;
    const host = document.getElementById('liveChannelList');
    if (!host) return;
    clear(host);
    host.appendChild(spinner('频道加载中…'));
    try {
      const params = new URLSearchParams({ pg: String(liveState.pg), size: String(liveState.size), t: String(Date.now()) });
      if (liveState.group) params.set('group', liveState.group);
      if (liveState.wd) params.set('wd', liveState.wd);
      const data = await api(`/api/live/channels?${params}`);
      if (request !== liveState.request) return;
      if (data.collecting) {
        clear(host);
        host.appendChild(spinner('直播源首次采集中，稍候自动加载…'));
        return;
      }
      liveState.channels = Array.isArray(data.list) ? data.list : [];
      liveState.total = Number(data.total) || 0;
      liveState.pg = Number(data.page) || 1;
      liveState.pagecount = Number(data.pagecount) || 1;
      clear(host);
      const count = document.getElementById('liveCount');
      if (count) count.textContent = `${liveState.total} 个频道`;
      if (!liveState.channels.length) {
        host.appendChild(el('div', { class: 'empty' }, '没有符合条件的频道'));
      } else {
        liveState.channels.forEach((channel) => {
          const logo = el('span', { class: 'live-channel-logo' }, channel.name.slice(0, 1));
          if (channel.logo) {
            const img = el('img', { src: channel.logo, alt: '', loading: 'lazy', onerror: () => img.remove() });
            logo.appendChild(img);
          }
          host.appendChild(el('button', {
            class: 'live-channel', 'data-id': channel.id,
            onclick: () => selectLiveChannel(channel),
          }, [
            logo,
            el('span', { class: 'live-channel-info' }, [
              el('span', { class: 'live-channel-name', title: channel.name }, channel.name),
              el('span', { class: 'live-channel-meta' }, `${channel.group} · ${channel.lines.length} 条线路`),
            ]),
          ]));
        });
        // 列表渲染完再后台批量探活，不阻塞首屏
        markLiveHealth(liveState.channels, request);
      }
      const pager = document.getElementById('livePager');
      if (pager) {
        clear(pager);
        if (liveState.pagecount > 1) {
          pager.appendChild(el('button', { class: 'btn ghost', disabled: liveState.pg <= 1, onclick: () => { liveState.pg -= 1; loadLiveChannels(); } }, '上一页'));
          pager.appendChild(el('span', { class: 'page-info' }, `${liveState.pg} / ${liveState.pagecount}`));
          pager.appendChild(el('button', { class: 'btn ghost', disabled: liveState.pg >= liveState.pagecount, onclick: () => { liveState.pg += 1; loadLiveChannels(); } }, '下一页'));
        }
      }
      const current = liveState.channels.find((channel) => liveState.current && channel.id === liveState.current.id);
      if (current) selectLiveChannel(current);
      else if (liveState.channels[0]) selectLiveChannel(liveState.channels[0]);
      else {
        stopLivePlayback();
        liveState.current = null;
        const name = document.getElementById('liveChannelName');
        if (name) name.textContent = '未选择频道';
        liveStatus('请选择其他分组或修改搜索词');
      }
    } catch (error) {
      if (request !== liveState.request) return;
      clear(host);
      host.appendChild(banner('warn', `频道加载失败：${error.message}`));
      host.appendChild(el('button', { class: 'btn ghost', onclick: loadLiveChannels }, '重试'));
    }
  }

  function renderLive() {
    stopLivePlayback();
    clear(app);
    app.appendChild(el('section', { class: 'hero live-hero' }, [
      el('h2', {}, '电视直播'),
      el('p', {}, '聚合多份公开 M3U 清单，同名频道自动合并多线路。播放由浏览器直连直播源，失效线路会自动切换。'),
      el('div', { class: 'live-meta', id: 'liveMeta' }, '正在采集直播清单…'),
    ]));
    const search = el('input', {
      type: 'search', id: 'liveSearchInput', placeholder: '搜索频道名…', value: liveState.wd,
    });
    // 输入防抖 300ms：清单有 4000+ 频道，每敲一个字都请求一次会白白打满服务端过滤。
    let searchTimer = null;
    const runLiveSearch = () => {
      clearTimeout(searchTimer);
      searchTimer = null;
      liveState.wd = search.value.trim();
      liveState.pg = 1;
      loadLiveChannels();
    };
    search.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(runLiveSearch, 300);
    });
    search.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') runLiveSearch();
    });
    app.appendChild(el('section', { class: 'cat-panel live-controls' }, [
      el('div', { class: 'live-group-bar', id: 'liveGroups' }),
      el('div', { class: 'live-search-row' }, [
        search,
        el('button', { class: 'btn', onclick: () => { liveState.wd = search.value.trim(); liveState.pg = 1; loadLiveChannels(); } }, '搜索'),
        el('a', { class: 'btn ghost', href: authLink('/live.m3u'), target: '_blank', rel: 'noopener' }, '合并 M3U'),
      ]),
    ]));
    app.appendChild(el('div', { class: 'live-layout' }, [
      el('section', { class: 'live-player-panel', id: 'livePlayerPanel' }, [
        el('div', { class: 'live-video-wrap' }, [
          el('video', { id: 'liveVideo', controls: true, playsinline: true, autoplay: true, muted: true }),
          el('div', { class: 'live-player-empty', id: 'livePlayerEmpty' }, '选择右侧频道开始播放'),
        ]),
        el('div', { class: 'live-now' }, [
          el('div', { class: 'live-now-title' }, [
            el('h3', { id: 'liveChannelName' }, '未选择频道'),
            el('span', { class: 'live-group-badge', id: 'liveGroupBadge' }, 'LIVE'),
          ]),
          el('p', { id: 'liveStatus' }, '频道加载后将自动尝试首条线路'),
        ]),
        el('div', { class: 'live-lines', id: 'liveLines' }),
      ]),
      el('aside', { class: 'live-channel-panel' }, [
        el('div', { class: 'live-list-head' }, [el('h3', {}, '频道列表'), el('span', { id: 'liveCount' }, '加载中…')]),
        el('div', { class: 'live-channel-list', id: 'liveChannelList' }),
        el('div', { class: 'pager live-pager', id: 'livePager' }),
      ]),
    ]));
    liveWarmTries = 0;
    clearTimeout(liveWarmTimer);
    liveWarmTimer = null;
    loadLiveGroups().then(loadLiveChannels).catch((error) => {
      const meta = document.getElementById('liveMeta');
      if (meta) meta.textContent = `直播清单采集失败：${error.message}`;
      const host = document.getElementById('liveChannelList');
      if (host) { clear(host); host.appendChild(banner('warn', `直播暂不可用：${error.message}`)); host.appendChild(el('button', { class: 'btn ghost', onclick: renderLive }, '重新采集')); }
    });
  }

  // ---- tvbox ----
  async function renderTvbox() {
    clear(app);
    app.appendChild(el('section', { class: 'hero' }, [
      el('h2', {}, 'TVBox 配置'),
      el('p', {}, '将下方配置地址填入 TVBox / 影视仓等播放器的「配置地址」，即可加载「趣影」点播与直播源。'),
    ]));
    const panel = el('div', { class: 'panel' });
    app.appendChild(panel);
    panel.appendChild(el('h3', {}, '配置地址'));
    // 账号 token 注入配置地址
    const token = auth ? auth.token : '';
    if (site.requireCard && !token) {
      panel.appendChild(el('div', { class: 'banner warn', style: 'margin-bottom:10px' }, [
        '未登录：登录后即可获取带授权令牌的 TVBox 配置地址。',
        el('button', { class: 'btn small', style: 'margin-left:10px', onclick: () => openAuthModal('login') }, '登录 / 注册'),
      ]));
    }
    const row = el('div', { class: 'copy-row' });
    const cfgUrl = `${location.origin}/api/vod/tvbox${token ? '?token=' + encodeURIComponent(token) : ''}`;
    row.appendChild(el('code', {}, authPlaceholderText(cfgUrl)));
    const copyBtn = el('button', { class: 'btn', onclick: async () => {
      try { await navigator.clipboard.writeText(cfgUrl); copyBtn.textContent = '已复制 ✓'; setTimeout(() => copyBtn.textContent = '复制', 1500); }
      catch { copyBtn.textContent = '复制失败'; }
    } }, '复制');
    row.appendChild(copyBtn);
    panel.appendChild(row);

    panel.appendChild(el('h3', { style: 'margin-top:18px' }, '使用说明'));
    panel.appendChild(el('ul', { style: 'font-size:13px;color:var(--text-dim);line-height:1.9;padding-left:20px;margin:6px 0 0' }, [
      el('li', {}, '配置为 MacCMS 兼容源，接口为 '),
      el('li', {}, '支持分类筛选与二级分类、搜索、详情；播放地址由本站实时解析为短时有效的 m3u8。'),
      el('li', {}, '配置同时包含「趣影直播」M3U，同名频道的多条线路会保留在直播中。'),
      el('li', {}, '播放源：详情中「趣影一线」为暴风源，「趣影二线」为 4K 源；详情页也可在 Web 端直接播放。'),
      el('li', {}, '如播放器无法加载，请确认配置地址可公网访问，且当前部署域名与 PUBLIC_URL 一致。'),
    ]));
    const apiLi = panel.querySelector('ul li');
    if (apiLi) apiLi.appendChild(el('code', {}, '/api.php/provide/vod'));
    panel.appendChild(el('h3', { style: 'margin-top:18px' }, 'tvbox.json 内容'));
    const pre = el('pre', { class: 'json' }, '加载中…');
    panel.appendChild(pre);
    if (site.requireCard && !token) {
      pre.textContent = '登录后显示配置内容。';
      return;
    }
    try {
      const data = await api('/api/vod/tvbox');
      pre.textContent = authPlaceholderText(JSON.stringify(data, null, 2));
    } catch (e) {
      pre.textContent = `加载失败：${e.message}`;
    }
  }

  // ---- docs ----
  function renderDocs() {
    clear(app);
    app.appendChild(el('section', { class: 'hero' }, [
      el('h2', {}, 'API 文档'),
      el('p', {}, '以下接口基于当前站点域名，公开接口以 GET 为主；除播放、直播清单与图片响应外均返回 JSON。播放地址实时解析、不入库。'),
    ]));

    const groups = [
      ['片库', [
        ['GET', '/api/vod/list', '影片列表，支持分类与年份筛选', 'pg 页码；t 分类（见下方分类表）；year 年份'],
        ['GET', '/api/vod/search', '关键词搜索', 'wd（≤60 字）；pg 页码'],
        ['GET', '/api/vod/detail', '影片详情，含剧集与多播放源', 'ids 逗号分隔，最多 20 个'],
        ['GET', '/api/vod/kan', '首页/栏目推荐，仅返回本站可播片源', 'section=home|movie|tv|variety|anime；limit 1–30（默认 12）'],
        ['GET', '/api/vod/channels', '创意频道清单', '—'],
        ['GET/POST', '/api/vod/channel', '频道片源分页；猜你喜欢', 'id、pg；id=guess 时 POST JSON { seeds≤5, exclude≤20 }'],
      ]],
      ['播放', [
        ['GET', '/play.m3u8', '解析并 302 到媒体地址；浏览器播放失败跳回首页提示', 'id；p 集序号（从 0 开始）；r=1 跳过缓存强制重解析'],
        ['GET', '/resolve', '同 /play.m3u8，返回 JSON { code, msg, url, name }', 'id、p、r'],
        ['GET', '/img', '海报代理，仅允许白名单 CDN 域名', 'url'],
      ]],
      ['电视直播', [
        ['GET', '/api/live/groups', '直播分组、频道总数与采集源状态', '—'],
        ['GET', '/api/live/channels', '直播频道与多线路分页', 'group、wd、pg、size（1–100，默认 60）'],
        ['GET', '/live.m3u', '合并后的直播清单（TVBox 用）', 'token（开启账号授权时必填）'],
        ['GET', '/live-proxy.m3u8', '代理 HTTP 直播清单并改写分片地址（HTTPS 页面兜底）', 'url'],
        ['GET', '/live-seg', '代理直播分片', 'url'],
        ['GET', '/api/live/warm', '定时任务预热直播快照，返回 { ok, total, updatedAt }', '—'],
        ['POST', '/api/live/refresh', '强制重新采集直播（需后台会话 + 同源）', '—'],
      ]],
      ['账号', [
        ['POST', '/api/auth/register', '注册并发送邮箱验证邮件（需激活码）', 'username、password、email、code'],
        ['POST', '/api/auth/verify-email', '用 6 位验证码完成邮箱验证并登录', 'email、code'],
        ['GET', '/api/auth/verify-email', '邮件一键验证链接，成功后跳回首页并登录', 'token'],
        ['POST', '/api/auth/resend-verification', '重新发送验证邮件', 'email'],
        ['POST', '/api/auth/login', '账号登录（需先完成邮箱验证）', 'username、password'],
        ['POST', '/api/auth/logout', '退出当前 token', '—'],
        ['GET', '/api/auth/me', '当前账号与令牌', '—'],
        ['POST', '/api/auth/renew', '使用激活码续期（需登录）', 'code'],
      ]],
      ['站点与授权', [
        ['GET', '/api/health', '健康检查：存储后端、数据库探测与缓存 TTL', '—'],
        ['GET', '/api/site', '站点配置：名称、公告、页脚、广告与授权开关', '—'],
        ['GET', '/api/ads', '公开广告位', 'slot=carousel（默认）或 nav'],
        ['GET', '/api/card/verify', '校验激活码（只查不核销）', 'code'],
      ]],
      ['TVBox / MacCMS 兼容', [
        ['GET', '/api/vod/tvbox', 'TVBox 配置 JSON（正确端点是这里，不是 /tvbox.json）', 'token（开启账号授权时必填）'],
        ['GET', '/api.php/provide/vod', 'MacCMS 兼容入口，别名 /vod', 'ac=list|detail；t、pg、wd、ids、year；token'],
      ]],
    ];
    const bodyRows = [];
    groups.forEach(([title, rows]) => {
      bodyRows.push(el('tr', { class: 'docs-group' }, [el('td', { colspan: '4' }, title)]));
      rows.forEach((r) => bodyRows.push(el('tr', {}, r.map((c, i) => el('td', {}, i === 1 ? el('code', {}, c) : c)))));
    });
    const table = el('table', { class: 'docs' }, [
      el('thead', {}, [el('tr', {}, ['方法', '路径', '说明', '参数'].map((h) => el('th', {}, h)))]),
      el('tbody', {}, bodyRows),
    ]);
    const panel1 = el('div', { class: 'panel' }, [el('h3', {}, '接口列表'), table]);
    app.appendChild(panel1);

    const catRows = [];
    CATEGORIES.forEach((grp) => grp.items.forEach((c) => {
      catRows.push([grp.group, c.name, c.t || '（空）']);
      (c.subs || []).forEach((s) => catRows.push([`${grp.group} · ${c.name}`, s.name, String(s.t)]));
    }));
    RANKS.forEach((r) => catRows.push(['榜单（排序，非一级分类）', r.name, r.t]));
    const catTable = el('table', { class: 'docs' }, [
      el('thead', {}, [el('tr', {}, ['分组', '名称', 't 值'].map((h) => el('th', {}, h)))]),
      el('tbody', {}, catRows.map((r) => el('tr', {}, r.map((c) => el('td', {}, c))))),
    ]);
    app.appendChild(el('div', { class: 'panel' }, [el('h3', {}, '分类参数 t'), catTable]));

    app.appendChild(el('div', { class: 'panel' }, [
      el('h3', {}, '调用约定'),
      el('p', { style: 'font-size:13px;color:var(--text-dim);line-height:1.8' },
        '授权：开启 REQUIRE_CARD 后，片库、播放、直播分组/频道/清单、TVBox 与 MacCMS 接口需携带账号令牌；读取顺序为 ?token= → X-Auth-Token 请求头 → Authorization: Bearer → qy_auth Cookie。卡密仅用于注册/续期激活，旧 ?code= 在迁移期仍可临时访问。'),
      el('p', { style: 'font-size:13px;color:var(--text-dim);line-height:1.8' },
        '数据来自公开影视元数据接口，本站不存储影片文件。播放地址为短时有效的 m3u8，访问 /play.m3u8 时实时解析。'),
      el('p', { style: 'font-size:13px;color:var(--text-dim);line-height:1.8' },
        '返回：列表与详情使用 MacCMS 字段（code、page、pagecount、total、list）；详情里的播放地址统一改写为本站 /play.m3u8?id=&p=，TVBox 与客户端无需关心上游域名。'),
      el('p', { style: 'font-size:13px;color:var(--text-dim);line-height:1.8' },
        '榜单参数：t=new 最新（豆瓣新片榜）、t=hot 最热（豆瓣实时热门电影与剧集）、t=score 高分推荐（豆瓣电影 Top250），标题再按片名精确匹配本站可播片源，均可与 year 组合使用；它们也出现在 TVBox 的分类（class）中。'),
      el('p', { style: 'font-size:13px;color:var(--text-dim);line-height:1.8' },
        '播放源：详情 vod_play_from 中「趣影一线」为暴风源，「趣影二线」为厂长源；暴风条目会按片名+年份对位厂长可播地址，vod_play_url 以 $$$ 与之一一对应。'),
      el('p', { style: 'font-size:13px;color:var(--text-dim);line-height:1.8' },
        '创意频道：/api/vod/channels 返回频道清单（高分榜、口碑榜、猜你喜欢、影视系列、明星频道、国漫）。频道片源优先从本站数据库筛选，不足时自动采集并入库；高分榜/口碑榜评分来自采集站点，非豆瓣官方数据。id=guess 需 POST JSON：seeds（最近浏览的影片 ID，≤5 个）、exclude（需排除的 ID，≤20 个），无有效种子时回退口碑榜；该接口响应为 no-store，浏览记录不上共享缓存。'),
      el('p', { style: 'font-size:13px;color:var(--text-dim);line-height:1.8' },
        '推荐片单：/api/vod/kan 采集公开首页与各栏目（section=home/movie/tv/variety/anime）的推荐标题，再用片名精确匹配本站已有的厂长 / 暴风片源，返回的 vod_id 均为本站可播放 ID；推荐来源仅作标题参考，不直接播放。全部匹配失败时回退为对应分类列表（source=fallback）。'),
    ]));

    app.appendChild(el('div', { class: 'panel' }, [
      el('h3', {}, '调用示例'),
      el('pre', { style: 'margin:0;font-size:12.5px;line-height:1.9;color:var(--text-dim);white-space:pre-wrap;word-break:break-all' }, [
        'curl "<站点>/api/vod/list?t=1&pg=1"',
        'curl "<站点>/api/vod/search?wd=庆余年"',
        'curl "<站点>/api/vod/detail?ids=<影片ID>"',
        'curl "<站点>/play.m3u8?id=<影片ID>&p=0"',
        'curl "<站点>/api/live/channels?group=卫视&size=20"',
        'curl "<站点>/api/vod/tvbox?token=<账号令牌>"',
      ].join('\n')),
    ]));
  }

  // ---- router ----
  function setView(v) {
    if (state.view === 'live' && v !== 'live') stopLivePlayback();
    state.view = v;
    document.querySelectorAll('.nav-link').forEach((a) => a.classList.toggle('active', a.dataset.view === v));
    if (v === 'home') renderHome();
    else if (v === 'search') renderSearch();
    else if (v === 'channels') renderChannels();
    else if (v === 'live') renderLive();
    else if (v === 'tvbox') renderTvbox();
    else if (v === 'docs') renderDocs();
  }

  document.querySelectorAll('.nav-link[data-view]').forEach((a) => {
    a.addEventListener('click', (e) => { e.preventDefault(); setView(a.dataset.view); });
  });

  // ---- boot ----
  async function boot() {
    await Promise.all([refreshAuth(), refreshOAuthProviders()]);
    updateAuthButton();
    const authBtn = document.getElementById('authBtn');
    if (authBtn) authBtn.addEventListener('click', () => { if (auth) openAccountModal(); else openAuthModal('login'); });
    // 邮箱一键验证链接跳回：成功时服务端已下发 Cookie，失败时提示重新发送。
    const verified = bootParams.get('verified');
    const verifyError = bootParams.get('verify_error');
    if (verified || verifyError) {
      if (verified) {
        await refreshAuth();
        updateAuthButton();
        flash('邮箱验证成功，已登录');
      } else {
        flash('验证链接无效或已过期，请重新发送验证邮件', 'warn');
        openAuthModal('login');
      }
      const clean = new URL(location.href);
      clean.searchParams.delete('verified');
      clean.searchParams.delete('verify_error');
      history.replaceState(null, '', clean.toString());
    }
    // 第三方登录回跳：成功时服务端已下发 Cookie，失败时给出对应原因。
    const oauthOk = bootParams.get('oauth');
    const oauthError = bootParams.get('oauth_error');
    if (oauthOk || oauthError) {
      if (oauthOk) {
        await refreshAuth();
        updateAuthButton();
        flash('已通过第三方账号登录');
      } else {
        flash(OAUTH_ERRORS[oauthError] || OAUTH_ERRORS.failed, 'warn');
        openAuthModal('login');
      }
      const clean = new URL(location.href);
      clean.searchParams.delete('oauth');
      clean.searchParams.delete('oauth_error');
      history.replaceState(null, '', clean.toString());
    }
    try {
      const conf = await api('/api/site');
      site = { ...site, ...conf };
    } catch { /* 使用默认站点配置 */ }
    document.title = `${site.name} · 影视直播`;
    const nameEl = document.querySelector('.brand-text h1');
    const subEl = document.querySelector('.brand-text .subtitle');
    if (nameEl) nameEl.textContent = site.name;
    if (subEl) subEl.textContent = site.subtitle;
    const footEl = document.querySelector('.footer p');
    if (footEl && site.footer) footEl.textContent = site.footer;
    refreshHealth();
    loadNavAd();
    renderHome();
  }

  boot();
})();
