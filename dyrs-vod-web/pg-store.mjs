// 趣影外部 PostgreSQL 数据层：异步接口，表结构与本地 SQLite 版保持一致，
// 供 Vercel + Neon 等环境使用。连接串优先读 DATABASE_URL，其次 POSTGRES_URL / POSTGRES_URL_NON_POOLING；
// 也可用 PGHOST/PGUSER/PGPASSWORD/PGDATABASE 组合配置。
// 实现后台设置、广告、卡密、会话与目录缓存的跨实例/跨重启持久化。
import crypto from 'node:crypto';
import pg from 'pg';
import { hashPassword, verifyPassword } from './password.mjs';

// pg 默认把 BIGINT 解析成字符串；这里的时间戳都是 epoch 毫秒（安全整数范围内），
// 转成 number 以保持与 MySQL / SQLite 后端一致的返回类型。
pg.types.setTypeParser(20, (value) => Number(value));

const MEDIA_RE = /\.(m3u8|mp4|m4v|mpd)(?:[?#]|$)/i;
const EPISODE_PAGE_RE = /^\/v_play\/[A-Za-z0-9_=-]+\.html$/;
const URL_FIELDS = /^(?:vod_(?:play|down)_(?:url|from|server|note))$/i;

const DEFAULT_SETTINGS = {
  site_name: '趣影',
  site_subtitle: '高清影视 · 即搜即看',
  site_notice: '',
  footer_text: '本站仅聚合公开影视元数据与播放源信息，不存储任何影片文件。数据来源于公开接口，仅供学习交流。',
  ads_enabled: '1',
  carousel_interval: '5000',
  blocked_words: '',
  collect_token: '',
  collect_cursor: '{"ci":0,"page":1}',
  collect_last_run: '',
  collect_total: '0',
};
const AD_SLOTS = new Set(['carousel', 'nav']);
const CAROUSEL_MAX = 5;
const NAV_MAX = 5;
const CARD_STATUS = new Set(['unused', 'used', 'disabled']);
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function text(value) { return String(value == null ? '' : value); }
function str(value, max = 500) { return String(value == null ? '' : value).trim().slice(0, max); }
function nameKey(value) {
  return text(value).normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
}
function now() { return Date.now(); }
function hasValue(value) {
  return value != null && value !== '' && (!Array.isArray(value) || value.length > 0);
}
function likePattern(value) {
  return `%${nameKey(value).replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}
function cleanPayload(row) {
  const payload = {};
  for (const [key, value] of Object.entries(row || {})) {
    if (URL_FIELDS.test(key)) continue;
    payload[key] = value;
  }
  return payload;
}
function episodeGroups(playUrl) {
  const groups = [];
  let seq = 0;
  for (const raw of text(playUrl).split(/\${3,}/)) {
    const episodes = [];
    for (const pair of text(raw).split('#')) {
      const separator = pair.indexOf('$');
      if (separator < 0) continue;
      const url = pair.slice(separator + 1).trim();
      let episodePage = false;
      try { episodePage = EPISODE_PAGE_RE.test(new URL(url).pathname); } catch {}
      if (!url || (!MEDIA_RE.test(url) && !episodePage)) continue;
      episodes.push({ seq, name: pair.slice(0, separator) || '播放' });
      seq += 1;
    }
    if (episodes.length) groups.push(episodes);
  }
  return groups;
}
function rowToVod(row) {
  const payload = JSON.parse(row.payload_json);
  const groups = JSON.parse(row.episodes_json);
  const id = encodeURIComponent(row.vod_id);
  payload.vod_id = hasValue(payload.vod_id) ? payload.vod_id : row.vod_id;
  payload.vod_name = row.name;
  payload.type_id = row.type_id;
  payload.vod_year = row.year;
  payload.vod_area = row.area;
  payload.vod_play_from = groups.map((_g, i) => `趣影${i + 1}线`).join('$$$');
  payload.vod_play_url = groups.map((group) => group.map((ep) => `${ep.name}$/play.m3u8?id=${id}&p=${ep.seq}`).join('#')).join('$$$');
  return payload;
}
function randomCode(prefix = 'QY') {
  const seg = () => Array.from({ length: 4 }, () => CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)]).join('');
  return `${prefix}-${seg()}-${seg()}-${seg()}`;
}
const DAY_MS = 86400000;
function cardExpiry(row) {
  // days === 0 表示永久，不计算到期时间；未核销也返回 null
  if (!row || !row.used_at) return null;
  const days = Number(row.days);
  if (!days) return null;
  return row.used_at + days * DAY_MS;
}
// 授权语义评估：unused 未核销、used 在有效期内（含永久）→ 有效；disabled/过期 → 无效。
function assessCard(row, nowMs) {
  if (!row) return { valid: false, reason: '卡密不存在' };
  if (row.status === 'disabled') return { valid: false, reason: '卡密已停用', expiresAt: cardExpiry(row) };
  const exp = cardExpiry(row);
  // exp == null：未核销或永久卡，均不过期
  if (exp != null && exp <= nowMs) return { valid: false, reason: '卡密已过期', expiresAt: exp };
  return {
    valid: true,
    days: Number(row.days),
    expiresAt: exp,
    fresh: row.used_at == null,
  };
}
function tokenHash(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}
function isHttpUrl(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch { return false; }
}

// 逐条执行，避免依赖 multipleStatements；全部为幂等语句。
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS vods (
     vod_id VARCHAR(64) PRIMARY KEY,
     source VARCHAR(16) NOT NULL,
     name VARCHAR(255) NOT NULL DEFAULT '',
     name_key VARCHAR(255) NOT NULL DEFAULT '',
     type_id VARCHAR(16) NOT NULL DEFAULT '',
     year VARCHAR(16) NOT NULL DEFAULT '',
     area VARCHAR(64) NOT NULL DEFAULT '',
     payload_json TEXT NOT NULL,
     episodes_json TEXT NOT NULL,
     detail_ready SMALLINT NOT NULL DEFAULT 0,
     fetched_at BIGINT NOT NULL,
     expires_at BIGINT NOT NULL
   )`,
  'CREATE INDEX IF NOT EXISTS idx_vods_name_key ON vods (name_key)',
  `CREATE TABLE IF NOT EXISTS queries (
     query_key VARCHAR(255) PRIMARY KEY,
     kind VARCHAR(32) NOT NULL,
     page INT NOT NULL DEFAULT 1,
     pagecount INT NOT NULL DEFAULT 1,
     total INT NOT NULL DEFAULT 0,
     ids_json TEXT NOT NULL,
     fetched_at BIGINT NOT NULL,
     expires_at BIGINT NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS settings (
     "key" VARCHAR(64) PRIMARY KEY,
     value TEXT NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS ads (
     id BIGSERIAL PRIMARY KEY,
     slot VARCHAR(16) NOT NULL DEFAULT 'carousel',
     title VARCHAR(80) NOT NULL DEFAULT '',
     image VARCHAR(800) NOT NULL DEFAULT '',
     link VARCHAR(800) NOT NULL DEFAULT '',
     sort INT NOT NULL DEFAULT 0,
     enabled SMALLINT NOT NULL DEFAULT 1,
     created_at BIGINT NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS card_keys (
     id BIGSERIAL PRIMARY KEY,
     code VARCHAR(64) NOT NULL UNIQUE,
     days INT NOT NULL DEFAULT 30,
     status VARCHAR(16) NOT NULL DEFAULT 'unused',
     note VARCHAR(120) NOT NULL DEFAULT '',
     used_at BIGINT NULL,
     created_at BIGINT NOT NULL
   )`,
  'CREATE INDEX IF NOT EXISTS idx_card_status ON card_keys (status, id)',
  `CREATE TABLE IF NOT EXISTS card_devices (
     code VARCHAR(64) NOT NULL,
     device_id VARCHAR(64) NOT NULL,
     first_seen BIGINT NOT NULL,
     last_seen BIGINT NOT NULL,
     ua VARCHAR(200) NOT NULL DEFAULT '',
     ip VARCHAR(64) NOT NULL DEFAULT '',
     PRIMARY KEY (code, device_id)
   )`,
  'CREATE INDEX IF NOT EXISTS idx_card_devices_seen ON card_devices (code, last_seen)',
  `CREATE TABLE IF NOT EXISTS admin_sessions (
     token VARCHAR(64) PRIMARY KEY,
     created_at BIGINT NOT NULL,
     expires_at BIGINT NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS manual_vods (
     vod_id VARCHAR(64) PRIMARY KEY,
     updated_at BIGINT NOT NULL,
     payload TEXT NOT NULL
   )`,
  // 直播快照：单行 id=1 整包保存（频道+分组+源状态），冷启动/跨实例直接读库。
  `CREATE TABLE IF NOT EXISTS live_snapshots (
     id SMALLINT PRIMARY KEY,
     updated_at BIGINT NOT NULL,
     payload_json TEXT NOT NULL
   )`,
  // 后台自定义直播源：用户通过后台导入的 M3U 清单 URL，采集时会读取。
  `CREATE TABLE IF NOT EXISTS live_custom_sources (
     id SERIAL PRIMARY KEY,
     name TEXT NOT NULL UNIQUE,
     url TEXT NOT NULL,
     always SMALLINT NOT NULL DEFAULT 0,
     enabled SMALLINT NOT NULL DEFAULT 1,
     entry_count INTEGER NOT NULL DEFAULT 0,
     payload TEXT NOT NULL DEFAULT '',
     updated_at BIGINT NOT NULL
   )`,
  // 兼容已建表的老库
  `ALTER TABLE live_custom_sources ADD COLUMN IF NOT EXISTS payload TEXT NOT NULL DEFAULT ''`,
];

function connectionUrl(env = process.env) {
  return env.DATABASE_URL
    || env.POSTGRES_URL
    || env.POSTGRES_URL_NON_POOLING
    || '';
}

export function postgresConfigured(env = process.env) {
  if (connectionUrl(env)) return true;
  return Boolean(env.PGHOST && env.PGUSER && env.PGDATABASE);
}

// Neon 等托管数据库会主动断开空闲连接；不监听该事件会导致进程崩溃。
function attachIdleErrorHandler(pool) {
  pool.on('error', (error) => {
    console.warn('[quying] postgres pool error:', error && error.message ? error.message : error);
  });
  return pool;
}

export function createPostgresPool(env = process.env) {
  const url = connectionUrl(env);
  if (url) {
    return attachIdleErrorHandler(new pg.Pool({
      connectionString: url,
      ssl: { rejectUnauthorized: false },
      max: 5,
      connectionTimeoutMillis: 8000,
    }));
  }
  const host = env.PGHOST;
  const config = {
    host,
    port: Number(env.PGPORT) || 5432,
    user: env.PGUSER,
    password: env.PGPASSWORD,
    database: env.PGDATABASE,
    max: Number(env.PG_CONNECTION_LIMIT) || 5,
    connectionTimeoutMillis: 8000,
  };
  const local = /^(localhost|127\.0\.0\.1|::1)$/i.test(String(host || ''));
  config.ssl = local || env.PGSSL === '0' ? false : { rejectUnauthorized: false };
  return attachIdleErrorHandler(new pg.Pool(config));
}

// Workers 专用：Cloudflare 禁止跨请求复用 I/O 对象，所以每个请求新建一条连接。
// 连接串优先取 Hyperdrive 绑定（env.HYPERDRIVE.connectionString），其次 Neon 直连串。
let workersSchemaReady = false;

export async function createWorkersPostgresStores(env, { initialPassword } = {}) {
  const connectionString = (env.HYPERDRIVE && env.HYPERDRIVE.connectionString) || connectionUrl(env);
  if (!connectionString) throw new Error('Cloudflare 未配置 HYPERDRIVE 或 DATABASE_URL');
  // Hyperdrive / Neon 都要求 TLS；Hyperdrive 使用 Cloudflare 自签证书，关闭链校验。
  const ssl = /sslmode=disable|sslmode=no-verify/i.test(connectionString) ? false : { rejectUnauthorized: false };
  const client = new pg.Client({ connectionString, ssl });
  await client.connect();
  const pool = {
    query: (sql, params) => client.query(sql, params),
    // PgCatalogStore 的事务方法会 pool.connect()，这里复用同一条连接。
    connect: async () => ({
      query: (sql, params) => client.query(sql, params),
      release: () => {},
    }),
    end: async () => { try { await client.end(); } catch {} },
  };
  try {
    const catalogStore = new PgCatalogStore(pool);
    const adminStore = new PgAdminStore(pool, { initialPassword });
    if (!workersSchemaReady) {
      await catalogStore.initSchema();
      await adminStore.init();
      workersSchemaReady = true;
    }
    return { catalogStore, adminStore, backend: 'postgres', close: async () => { await pool.end(); } };
  } catch (error) {
    await pool.end();
    throw error;
  }
}

// ---------------- Catalog ----------------

export class PgCatalogStore {
  constructor(pool) {
    this.pool = pool;
  }

  async _q(sql, params = []) {
    const result = await this.pool.query(sql, params);
    return result.rows;
  }

  async initSchema() {
    const conn = await this.pool.connect();
    try {
      await conn.query('BEGIN');
      for (const stmt of SCHEMA) await conn.query(stmt);
      await conn.query('COMMIT');
    } catch (error) {
      await conn.query('ROLLBACK');
      throw error;
    } finally {
      conn.release();
    }
  }

  async saveVod(row, ttl, time) {
    const id = text(row && row.vod_id);
    if (!id) return;
    const prevRows = await this._q('SELECT * FROM vods WHERE vod_id = $1', [id]);
    const previous = prevRows[0];
    const previousPayload = previous ? JSON.parse(previous.payload_json) : {};
    const previousEpisodes = previous ? JSON.parse(previous.episodes_json) : [];
    const incoming = cleanPayload(row);
    const payload = { ...previousPayload };
    for (const [key, value] of Object.entries(incoming)) {
      if (hasValue(value) || !hasValue(payload[key])) payload[key] = value;
    }
    const episodes = episodeGroups(row.vod_play_url);
    const storedEpisodes = episodes.length ? episodes : previousEpisodes;
    const detailReady = Boolean(
      (previous && previous.detail_ready) || storedEpisodes.length || (row.vod_content && row.vod_year),
    );
    const name = text(payload.vod_name);
    const expiresAt = detailReady && previous && previous.detail_ready && !episodes.length
      ? Math.max(previous.expires_at, time + ttl)
      : time + ttl;
    await this.pool.query(
      `INSERT INTO vods (vod_id, source, name, name_key, type_id, year, area, payload_json, episodes_json, detail_ready, fetched_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       ON CONFLICT (vod_id) DO UPDATE SET
         source = EXCLUDED.source, name = EXCLUDED.name, name_key = EXCLUDED.name_key,
         type_id = EXCLUDED.type_id, year = EXCLUDED.year, area = EXCLUDED.area,
         payload_json = EXCLUDED.payload_json, episodes_json = EXCLUDED.episodes_json,
         detail_ready = EXCLUDED.detail_ready, fetched_at = EXCLUDED.fetched_at, expires_at = EXCLUDED.expires_at`,
      [
        id, /^(?:cz|4kcz)-/.test(id) ? 'cz' : 'bfzy', name, nameKey(name),
        text(payload.type_id), text(payload.vod_year), text(payload.vod_area),
        JSON.stringify(payload), JSON.stringify(storedEpisodes), detailReady ? 1 : 0, time, expiresAt,
      ],
    );
  }

  async saveQuery(key, value, ttl) {
    const time = now();
    const list = Array.isArray(value && value.list) ? value.list : [];
    const conn = await this.pool.connect();
    try {
      await conn.query('BEGIN');
      await this._saveVodsConn(conn, list, ttl, time);
      await conn.query(
        `INSERT INTO queries (query_key, kind, page, pagecount, total, ids_json, fetched_at, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (query_key) DO UPDATE SET
           kind = EXCLUDED.kind, page = EXCLUDED.page, pagecount = EXCLUDED.pagecount,
           total = EXCLUDED.total, ids_json = EXCLUDED.ids_json,
           fetched_at = EXCLUDED.fetched_at, expires_at = EXCLUDED.expires_at`,
        [
          key, key.split(':', 1)[0], Number(value && value.page) || 1,
          Number(value && value.pagecount) || 1, Number(value && value.total) || list.length,
          JSON.stringify(list.map((row) => text(row && row.vod_id)).filter(Boolean)), time, time + ttl,
        ],
      );
      await conn.query('COMMIT');
    } catch (error) {
      await conn.query('ROLLBACK');
      throw error;
    } finally {
      conn.release();
    }
  }

  // 一次 INSERT ... 批量写入整页条目，避免每条两次往返（Neon/跨区时延敏感）。
  // payload 用 jsonb 合并，episodes 只在有新数据时覆盖，过期时间取较大值。
  async _saveVodsConn(conn, list, ttl, time) {
    const rows = [];
    for (const row of list) {
      const id = text(row && row.vod_id);
      if (!id) continue;
      const payload = cleanPayload(row);
      const name = text(payload.vod_name);
      const episodes = episodeGroups(row.vod_play_url);
      const detailReady = Boolean(episodes.length || (row.vod_content && row.vod_year));
      rows.push([
        id,
        /^(?:cz|4kcz)-/.test(id) ? 'cz' : 'bfzy',
        name, nameKey(name),
        text(payload.type_id), text(payload.vod_year), text(payload.vod_area),
        JSON.stringify(payload), JSON.stringify(episodes), detailReady ? 1 : 0,
        time, time + ttl,
      ]);
    }
    if (!rows.length) return;
    const params = [];
    const tuples = rows.map((row, index) => {
      const offset = index * row.length;
      for (const value of row) params.push(value);
      return `(${row.map((_, i) => `$${offset + i + 1}`).join(', ')})`;
    });
    await conn.query(
      `INSERT INTO vods (vod_id, source, name, name_key, type_id, year, area, payload_json, episodes_json, detail_ready, fetched_at, expires_at)
       VALUES ${tuples.join(', ')}
       ON CONFLICT (vod_id) DO UPDATE SET
         source = EXCLUDED.source, name = EXCLUDED.name, name_key = EXCLUDED.name_key,
         type_id = EXCLUDED.type_id, year = EXCLUDED.year, area = EXCLUDED.area,
         -- EXCLUDED.payload_json 是最新采集结果，但精简列表可能只有部分字段（vod_pic=null 等）。
         -- 用 jsonb_strip_nulls 去掉新 payload 里的 null 键，避免 null 覆盖已有的完整值。
         payload_json = ((vods.payload_json::jsonb || jsonb_strip_nulls(EXCLUDED.payload_json::jsonb))::text),
         episodes_json = CASE WHEN EXCLUDED.episodes_json = '[]' THEN vods.episodes_json ELSE EXCLUDED.episodes_json END,
         detail_ready = GREATEST(vods.detail_ready, EXCLUDED.detail_ready),
         fetched_at = EXCLUDED.fetched_at,
         expires_at = GREATEST(vods.expires_at, EXCLUDED.expires_at)`,
      params,
    );
  }

  async getQuery(key) {
    const rows = await this._q('SELECT * FROM queries WHERE query_key = $1', [key]);
    const query = rows[0];
    if (!query) return null;
    const ids = JSON.parse(query.ids_json);
    const stale = query.expires_at <= Date.now();
    if (!ids.length) {
      return { stale, value: { page: query.page, pagecount: query.pagecount, total: query.total, list: [] } };
    }
    // 一次取回整页，替代逐条 SELECT（40 条会放大成 40 次往返）。
    const vrows = await this._q('SELECT * FROM vods WHERE vod_id = ANY($1::text[])', [ids]);
    const byId = new Map(vrows.map((v) => [v.vod_id, v]));
    const list = [];
    for (const id of ids) {
      const v = byId.get(id);
      if (!v) return null;
      list.push(rowToVod(v));
    }
    return {
      stale,
      value: { page: query.page, pagecount: query.pagecount, total: query.total, list },
    };
  }

  async loadLiveSnapshot() {
    const rows = await this._q('SELECT payload_json FROM live_snapshots WHERE id = 1');
    if (!rows.length) return null;
    try { return JSON.parse(rows[0].payload_json); } catch { return null; }
  }

  async saveLiveSnapshot(snapshot) {
    const updatedAt = Date.parse(snapshot && snapshot.updatedAt) || Date.now();
    await this._q(
      `INSERT INTO live_snapshots (id, updated_at, payload_json) VALUES (1, $1, $2)
       ON CONFLICT (id) DO UPDATE SET updated_at = EXCLUDED.updated_at, payload_json = EXCLUDED.payload_json`,
      [updatedAt, JSON.stringify(snapshot)],
    );
  }

  async searchVods(wd, page = 1, withPlay = false) {
    const limit = 20;
    const key = nameKey(wd);
    // PostgreSQL 的 LIKE 默认转义字符即反斜杠，与 likePattern 的转义方式一致。
    const where = `name_key LIKE $1${withPlay ? " AND detail_ready = 1 AND episodes_json != '[]'" : ''}`;
    const params = [likePattern(key)];
    const countRows = await this._q(`SELECT count(*) AS n FROM vods WHERE ${where}`, params);
    const total = countRows[0].n;
    const rows = await this._q(
      `SELECT * FROM vods WHERE ${where}
       ORDER BY CASE WHEN name_key = $2 THEN 0 ELSE 1 END, fetched_at DESC, vod_id
       LIMIT $3 OFFSET $4`,
      [...params, key, limit, (page - 1) * limit],
    );
    return {
      page,
      pagecount: Math.max(1, Math.ceil(total / limit)),
      total,
      list: rows.map(rowToVod),
    };
  }

  // 频道候选池：与 SQLite 版 channelVods 同语义，供频道快照 localLoader 使用。
  // 评分/热度先正则校验再转数值，避免脏数据导致 ::float 报错。
  async channelVods(rule = {}) {
    const limit = Math.min(Math.max(Number(rule.limit) || 120, 1), 200);
    const scoreRaw = `payload_json::jsonb->>'vod_score'`;
    const hitsRaw = `payload_json::jsonb->>'vod_hits'`;
    const score = `CASE WHEN ${scoreRaw} ~ '^\\d+(\\.\\d+)?$' THEN (${scoreRaw})::float ELSE 0 END`;
    const hits = `CASE WHEN ${hitsRaw} ~ '^\\d+$' THEN (${hitsRaw})::bigint ELSE 0 END`;
    const actor = `payload_json::jsonb->>'vod_actor'`;
    const where = [];
    const params = [];
    const bind = (value) => { params.push(value); return `$${params.length}`; };
    let order = `${score} DESC, vod_id ASC`;

    if (rule.kind === 'score') {
      where.push(`${score} > 0`);
    } else if (rule.kind === 'praise') {
      where.push(`${score} >= 6`);
      order = `${hits} DESC, vod_id ASC`;
    } else if (rule.kind === 'series') {
      const keywords = (rule.keywords || []).slice(0, 10);
      if (!keywords.length) return { page: 1, pagecount: 1, total: 0, list: [] };
      where.push(`(${keywords.map((kw) => `name_key LIKE ${bind(likePattern(kw))}`).join(' OR ')})`);
    } else if (rule.kind === 'star' || rule.kind === 'guess') {
      const actors = (rule.actors || (rule.actor ? [rule.actor] : [])).slice(0, 6);
      const typeIds = rule.kind === 'guess' ? (rule.typeIds || []).slice(0, 8) : [];
      const or = [];
      for (const a of actors) or.push(`${actor} LIKE ${bind(likePattern(a))}`);
      if (typeIds.length) or.push(`type_id IN (${typeIds.map((t) => bind(text(t))).join(',')})`);
      if (!or.length) return { page: 1, pagecount: 1, total: 0, list: [] };
      where.push(`(${or.join(' OR ')})`);
      const exclude = (rule.exclude || []).slice(0, 30);
      if (exclude.length) where.push(`vod_id NOT IN (${exclude.map((id) => bind(text(id))).join(',')})`);
    } else if (rule.kind === 'guoman') {
      where.push(`(type_id = '40' OR (type_id IN ('4','41','42','43') AND area LIKE '%大陆%'))`);
    } else {
      return { page: 1, pagecount: 1, total: 0, list: [] };
    }

    const rows = await this._q(
      `SELECT * FROM vods WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ${limit}`,
      params,
    );
    return { page: 1, pagecount: 1, total: rows.length, list: rows.map(rowToVod) };
  }

  async seedsInfo(ids) {
    const list = (Array.isArray(ids) ? ids : []).slice(0, 5).map(text).filter(Boolean);
    if (!list.length) return [];
    return this._q(
      `SELECT vod_id, type_id, payload_json::jsonb->>'vod_actor' AS actor
       FROM vods WHERE vod_id IN (${list.map((_, i) => `$${i + 1}`).join(',')})`,
      list,
    );
  }

  async flushQueries() {
    const result = await this.pool.query('DELETE FROM queries');
    return Number((result && result.rowCount) || 0);
  }

  // ---- 后台自定义直播源 ----
  async listCustomLiveSources() {
    // 不返回 payload（可能是整份 M3U 文本），后台列表只需要元信息
    const { rows } = await this.pool.query(
      'SELECT id, name, url, always, enabled, entry_count, updated_at FROM live_custom_sources ORDER BY id ASC'
    );
    return rows;
  }

  async addCustomLiveSource({ name, url, always = 0, entry_count = 0, payload = '' }) {
    const now = Date.now();
    const { rows } = await this.pool.query(
      `INSERT INTO live_custom_sources (name, url, always, enabled, entry_count, payload, updated_at)
       VALUES ($1, $2, $3, 1, $4, $5, $6)
       ON CONFLICT (name) DO UPDATE SET url = EXCLUDED.url, always = EXCLUDED.always,
         enabled = 1, entry_count = EXCLUDED.entry_count, payload = EXCLUDED.payload,
         updated_at = EXCLUDED.updated_at
       RETURNING *`,
      [String(name || '').trim(), String(url || '').trim(), always ? 1 : 0, entry_count, String(payload || ''), now]
    );
    return rows[0] || null;
  }

  async updateCustomLiveSource(id, patch) {
    const row = (await this.pool.query('SELECT * FROM live_custom_sources WHERE id = $1', [Number(id)])).rows[0];
    if (!row) return null;
    const merged = { ...row, ...patch, id: row.id, updated_at: Date.now() };
    const { rows } = await this.pool.query(
      `UPDATE live_custom_sources SET name=$1, url=$2, always=$3, enabled=$4, entry_count=$5, payload=$6, updated_at=$7
       WHERE id=$8 RETURNING *`,
      [merged.name, merged.url, merged.always, merged.enabled, merged.entry_count, merged.payload || '', merged.updated_at, merged.id]
    );
    return rows[0] || null;
  }

  async deleteCustomLiveSource(id) {
    const result = await this.pool.query('DELETE FROM live_custom_sources WHERE id = $1', [Number(id)]);
    return Number((result && result.rowCount) || 0);
  }

  async getEnabledCustomLiveSources() {
    const { rows } = await this.pool.query('SELECT name, url, always, payload FROM live_custom_sources WHERE enabled = 1 ORDER BY id ASC');
    return rows.map((r) => ({ name: r.name, url: r.url, always: Boolean(r.always), payload: r.payload || '' }));
  }

  async close() {
    await this.pool.end();
  }
}

// ---------------- Admin ----------------

export class PgAdminStore {
  constructor(pool, { initialPassword } = {}) {
    this.pool = pool;
    this.initialPassword = initialPassword;
  }

  async _q(sql, params = []) {
    const result = await this.pool.query(sql, params);
    return result.rows;
  }

  async init() {
    const insertSetting = 'INSERT INTO settings ("key", value) VALUES ($1, $2) ON CONFLICT ("key") DO NOTHING';
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
      await this.pool.query(insertSetting, [key, value]);
    }
    const pwRows = await this._q('SELECT value FROM settings WHERE "key" = \'admin_password_hash\'');
    const password = pwRows[0];
    if (!password || !password.value) {
      await this.pool.query(
        'INSERT INTO settings ("key", value) VALUES (\'admin_password_hash\', $1) ON CONFLICT ("key") DO UPDATE SET value = EXCLUDED.value',
        [hashPassword(this.initialPassword || 'admin123')],
      );
    }
  }

  async getSettings() {
    const rows = await this._q('SELECT "key", value FROM settings');
    const result = { ...DEFAULT_SETTINGS };
    for (const row of rows) {
      if (row.key === 'admin_password_hash') continue;
      result[row.key] = row.value;
    }
    return result;
  }

  async updateSettings(patch = {}) {
    const allowed = new Set(Object.keys(DEFAULT_SETTINGS));
    const entries = Object.entries(patch).filter(([key]) => allowed.has(key));
    const conn = await this.pool.connect();
    try {
      await conn.query('BEGIN');
      for (const [key, value] of entries) {
        await conn.query(
          'INSERT INTO settings ("key", value) VALUES ($1, $2) ON CONFLICT ("key") DO UPDATE SET value = EXCLUDED.value',
          [key, str(value, 8000)],
        );
      }
      await conn.query('COMMIT');
    } catch (error) {
      await conn.query('ROLLBACK');
      throw error;
    } finally {
      conn.release();
    }
    return this.getSettings();
  }

  async verifyPassword(password) {
    const rows = await this._q('SELECT value FROM settings WHERE "key" = \'admin_password_hash\'');
    const row = rows[0];
    return !!(row && verifyPassword(password, row.value));
  }

  async setPassword(password) {
    await this.pool.query(
      'INSERT INTO settings ("key", value) VALUES (\'admin_password_hash\', $1) ON CONFLICT ("key") DO UPDATE SET value = EXCLUDED.value',
      [hashPassword(password)],
    );
  }

  // ---- 手动影片 ----
  async listManualVods() {
    const rows = await this._q('SELECT payload FROM manual_vods ORDER BY updated_at DESC');
    return rows
      .map((row) => { try { return JSON.parse(row.payload); } catch { return null; } })
      .filter(Boolean);
  }

  async saveManualVod(vod = {}) {
    const id = str(vod.vod_id, 64);
    if (!id) throw new Error('缺少影片 ID');
    await this.pool.query(
      'INSERT INTO manual_vods (vod_id, updated_at, payload) VALUES ($1, $2, $3) ON CONFLICT (vod_id) DO UPDATE SET updated_at = EXCLUDED.updated_at, payload = EXCLUDED.payload',
      [id, now(), JSON.stringify(vod)],
    );
    return vod;
  }

  async deleteManualVod(id) {
    await this.pool.query('DELETE FROM manual_vods WHERE vod_id = $1', [String(id || '')]);
    return true;
  }

  async createSession(ttlMs = 7 * 24 * 3600 * 1000) {
    const token = crypto.randomBytes(24).toString('hex');
    const created = now();
    await this.pool.query('INSERT INTO admin_sessions (token, created_at, expires_at) VALUES ($1, $2, $3)', [tokenHash(token), created, created + ttlMs]);
    await this.pool.query('DELETE FROM admin_sessions WHERE expires_at < $1', [created]);
    return token;
  }

  async validateSession(token) {
    if (!token) return false;
    const rows = await this._q('SELECT expires_at FROM admin_sessions WHERE token = $1', [tokenHash(token)]);
    const row = rows[0];
    return !!(row && row.expires_at > now());
  }

  async destroySession(token) {
    if (!token) return;
    await this.pool.query('DELETE FROM admin_sessions WHERE token = $1', [tokenHash(token)]);
  }

  normalizeAd(input = {}) {
    const slot = AD_SLOTS.has(input.slot) ? input.slot : 'carousel';
    const image = str(input.image, 800);
    const link = str(input.link, 800);
    if (image && !isHttpUrl(image)) throw new Error('图片地址必须是 http/https');
    if (link && !isHttpUrl(link) && !link.startsWith('/')) throw new Error('跳转链接必须是 http/https 或站内路径');
    return {
      slot,
      title: str(input.title, 80),
      image,
      link,
      sort: Number.isFinite(Number(input.sort)) ? Math.trunc(Number(input.sort)) : 0,
      enabled: input.enabled === false || input.enabled === 0 || input.enabled === '0' ? 0 : 1,
    };
  }

  async listAds(slot) {
    const where = slot && AD_SLOTS.has(slot) ? 'WHERE slot = $1' : '';
    const rows = await this._q(`SELECT * FROM ads ${where} ORDER BY sort ASC, id ASC`, where ? [slot] : []);
    return rows.map((row) => ({
      id: row.id, slot: row.slot, title: row.title, image: row.image, link: row.link,
      sort: row.sort, enabled: !!row.enabled, createdAt: row.created_at,
    }));
  }

  async publicAds(slot) {
    const settings = await this.getSettings();
    if (!settings.ads_enabled || settings.ads_enabled === '0') return [];
    const rows = await this._q('SELECT * FROM ads WHERE slot = $1 AND enabled = 1 ORDER BY sort ASC, id ASC', [slot]);
    const list = rows.map((row) => ({ id: row.id, title: row.title, image: row.image, link: row.link }));
    return slot === 'carousel' ? list.slice(0, CAROUSEL_MAX) : list;
  }

  async createAd(input) {
    const ad = this.normalizeAd(input);
    if (ad.slot === 'carousel') {
      const rows = await this._q("SELECT count(*) AS n FROM ads WHERE slot = 'carousel' AND enabled = 1");
      if (rows[0].n >= CAROUSEL_MAX) throw new Error(`轮播广告最多 ${CAROUSEL_MAX} 条，请先停用或删除旧广告`);
    }
    if (ad.slot === 'nav') {
      const rows = await this._q("SELECT count(*) AS n FROM ads WHERE slot = 'nav' AND enabled = 1");
      if (rows[0].n >= NAV_MAX) throw new Error(`导航广告最多 ${NAV_MAX} 条，请先停用或删除旧广告`);
    }
    const result = await this.pool.query(
      'INSERT INTO ads (slot, title, image, link, sort, enabled, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id',
      [ad.slot, ad.title, ad.image, ad.link, ad.sort, ad.enabled, now()],
    );
    return { id: result.rows[0].id, ...ad, enabled: !!ad.enabled };
  }

  async updateAd(id, input) {
    const cur = await this._q('SELECT * FROM ads WHERE id = $1', [Number(id)]);
    const current = cur[0];
    if (!current) throw new Error('广告不存在');
    const merged = {
      slot: input.slot === undefined ? current.slot : input.slot,
      title: input.title === undefined ? current.title : input.title,
      image: input.image === undefined ? current.image : input.image,
      link: input.link === undefined ? current.link : input.link,
      sort: input.sort === undefined ? current.sort : input.sort,
      enabled: input.enabled === undefined ? !!current.enabled : input.enabled,
    };
    const ad = this.normalizeAd(merged);
    await this.pool.query('UPDATE ads SET slot = $1, title = $2, image = $3, link = $4, sort = $5, enabled = $6 WHERE id = $7', [ad.slot, ad.title, ad.image, ad.link, ad.sort, ad.enabled, Number(id)]);
    return { id: Number(id), ...ad, enabled: !!ad.enabled };
  }

  async deleteAd(id) {
    const result = await this.pool.query('DELETE FROM ads WHERE id = $1', [Number(id)]);
    return result.rowCount > 0;
  }

  async generateCards({ count, days, prefix, note } = {}) {
    const total = Math.max(1, Math.min(500, Math.trunc(Number(count) || 1)));
    const rawDays = Math.trunc(Number(days));
    const validDays = Number.isFinite(rawDays) ? Math.max(0, Math.min(3650, rawDays)) : 30;
    const safePrefix = str(prefix, 8).replace(/[^A-Za-z0-9]/g, '').toUpperCase() || 'QY';
    const codes = [];
    const conn = await this.pool.connect();
    try {
      await conn.query('BEGIN');
      let guard = 0;
      while (codes.length < total && guard < total * 20) {
        guard += 1;
        const code = randomCode(safePrefix);
        // PostgreSQL 事务内唯一键冲突会中止整个事务，这里改用 ON CONFLICT 跳过重复。
        const inserted = await conn.query(
          'INSERT INTO card_keys (code, days, status, note, created_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (code) DO NOTHING RETURNING code',
          [code, validDays, 'unused', str(note, 120), now()],
        );
        // 极小概率重复，未插入则重新生成
        if (inserted.rowCount > 0) codes.push(code);
      }
      await conn.query('COMMIT');
    } catch (error) {
      await conn.query('ROLLBACK');
      throw error;
    } finally {
      conn.release();
    }
    return codes;
  }

  async listCards({ status, q, page = 1, pageSize = 20 } = {}) {
    const where = [];
    const params = [];
    if (CARD_STATUS.has(status)) { where.push(`status = $${params.length + 1}`); params.push(status); }
    const keyword = str(q, 40);
    if (keyword) { where.push(`code LIKE $${params.length + 1}`); params.push(`%${keyword.toUpperCase()}%`); }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const size = Math.max(1, Math.min(100, Math.trunc(Number(pageSize) || 20)));
    const current = Math.max(1, Math.trunc(Number(page) || 1));
    const countRows = await this._q(`SELECT count(*) AS n FROM card_keys ${clause}`, params);
    const total = countRows[0].n;
    const rows = await this._q(
      `SELECT * FROM card_keys ${clause} ORDER BY id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, size, (current - 1) * size],
    );
    return {
      total, page: current, pagecount: Math.max(1, Math.ceil(total / size)),
      list: rows.map((row) => {
        const exp = cardExpiry(row);
        return {
          id: row.id, code: row.code, days: row.days, status: row.status, note: row.note,
          usedAt: row.used_at, createdAt: row.created_at,
          expiresAt: exp,
          expired: row.status === 'used' && exp != null && exp <= now(),
        };
      }),
    };
  }

  async exportCards() {
    const rows = await this._q('SELECT * FROM card_keys ORDER BY id DESC');
    return rows.map((row) => {
      const exp = cardExpiry(row);
      return {
        code: row.code, days: row.days, status: row.status, note: row.note,
        usedAt: row.used_at, createdAt: row.created_at,
        expiresAt: exp,
        expired: row.status === 'used' && exp != null && exp <= now(),
      };
    });
  }

  async setCardStatus(id, status) {
    if (!CARD_STATUS.has(status)) throw new Error('非法状态');
    const result = await this.pool.query('UPDATE card_keys SET status = $1 WHERE id = $2', [status, Number(id)]);
    return result.rowCount > 0;
  }

  async deleteCard(id) {
    const rows = await this._q('SELECT code FROM card_keys WHERE id = $1', [Number(id)]);
    if (rows[0]) await this.pool.query('DELETE FROM card_devices WHERE code = $1', [rows[0].code]);
    const result = await this.pool.query('DELETE FROM card_keys WHERE id = $1', [Number(id)]);
    return result.rowCount > 0;
  }

  // 查询卡密当前是否有效（不核销）。授权语义：未核销或已核销且在有效期内均有效。
  async verifyCard(code) {
    const rows = await this._q('SELECT * FROM card_keys WHERE code = $1', [str(code, 40).toUpperCase()]);
    return assessCard(rows[0], now());
  }

  // 强制授权校验：未核销则原子核销（status→used、写 used_at），已核销则检查有效期。
  // 并发安全：仅在仍为 unused 时更新，命中 0 行说明被抢先核销，重读后按有效期判定。
  // 传入 device 时再叠加设备数限制：一卡最多 maxDevices 台活跃设备，idleMs 未活跃自动释放。
  async authorizeCard(code, device, limits) {
    const v = await this._authorizeKey(code);
    if (!v.valid || !device || !device.id) return v;
    const bind = await this._bindDevice(str(code, 40).toUpperCase(), device, limits);
    return bind.valid ? v : bind;
  }

  async _authorizeKey(code) {
    const key = str(code, 40).toUpperCase();
    if (!key) return { valid: false, reason: '缺少授权卡密' };
    const rows = await this._q('SELECT * FROM card_keys WHERE code = $1', [key]);
    const v = assessCard(rows[0], now());
    if (!v.valid) return v;
    if (v.fresh) {
      const nowMs = now();
      const res = await this.pool.query(
        "UPDATE card_keys SET status='used', used_at=$1 WHERE code=$2 AND status='unused'",
        [nowMs, key],
      );
      if (res.rowCount > 0) {
        return { valid: true, days: v.days, expiresAt: v.days ? nowMs + v.days * DAY_MS : null, fresh: true };
      }
      const rows2 = await this._q('SELECT * FROM card_keys WHERE code = $1', [key]);
      return assessCard(rows2[0], now());
    }
    return v;
  }

  // 设备绑定：已绑定刷新心跳（60 秒写库节流）；新设备在活跃名额内原子占用，
  // 超出返回 deviceLimit。长期未活跃设备先清理释放名额。
  async _bindDevice(key, device, { maxDevices = 2, idleMs = 15 * DAY_MS } = {}) {
    const nowMs = now();
    const id = str(device.id, 64);
    if (!id) return { valid: true };
    const ua = str(device.ua || '', 200);
    const ip = str(device.ip || '', 64);
    const activeSince = nowMs - idleMs;
    const existing = await this._q('SELECT last_seen FROM card_devices WHERE code=$1 AND device_id=$2', [key, id]);
    if (existing[0]) {
      if (nowMs - Number(existing[0].last_seen) > 60000) {
        await this.pool.query('UPDATE card_devices SET last_seen=$1, ua=$2, ip=$3 WHERE code=$4 AND device_id=$5', [nowMs, ua, ip, key, id]);
      }
      return { valid: true };
    }
    await this.pool.query('DELETE FROM card_devices WHERE code=$1 AND last_seen < $2', [key, activeSince]);
    // 显式 CAST：INSERT...SELECT 中同一参数在 SELECT 列表与子查询里会被推断成
    // text/varchar 两种类型，不报 cast 会触发 PG 42P08 inconsistent_types。
    const info = await this.pool.query(
      `INSERT INTO card_devices (code, device_id, first_seen, last_seen, ua, ip)
       SELECT $1::varchar, $2::varchar, $3::bigint, $4::bigint, $5::varchar, $6::varchar
       WHERE (SELECT count(*) FROM card_devices WHERE code=$1::varchar AND last_seen >= $7::bigint) < $8::int
       ON CONFLICT (code, device_id) DO NOTHING`,
      [key, id, nowMs, nowMs, ua, ip, activeSince, maxDevices],
    );
    if (info.rowCount > 0) return { valid: true };
    // 并发下另一请求可能刚插入同一设备
    const raced = await this._q('SELECT 1 AS x FROM card_devices WHERE code=$1 AND device_id=$2', [key, id]);
    if (raced[0]) return { valid: true };
    return { valid: false, reason: `设备数超限：每张卡密最多 ${maxDevices} 台设备，请联系站长解绑或等待闲置设备自动释放`, deviceLimit: true };
  }

  async listCardDevices(code) {
    return this._q('SELECT device_id, first_seen, last_seen, ua, ip FROM card_devices WHERE code=$1 ORDER BY last_seen DESC', [str(code, 40).toUpperCase()]);
  }

  async unbindCardDevice(code, deviceId, legacyOnly = false) {
    const key = str(code, 40).toUpperCase();
    if (legacyOnly) {
      await this.pool.query("DELETE FROM card_devices WHERE code=$1 AND device_id LIKE 'auto-%'", [key]);
      return true;
    }
    if (deviceId) {
      const res = await this.pool.query('DELETE FROM card_devices WHERE code=$1 AND device_id=$2', [key, str(deviceId, 64)]);
      return res.rowCount > 0;
    }
    await this.pool.query('DELETE FROM card_devices WHERE code=$1', [key]);
    return true;
  }

  async overview() {
    const count = async (sql) => {
      try { const rows = await this._q(sql); return rows[0].n; } catch { return 0; }
    };
    const cardStats = await this._q('SELECT status, count(*) AS n FROM card_keys GROUP BY status');
    const cards = { unused: 0, used: 0, disabled: 0 };
    for (const row of cardStats) if (row.status in cards) cards[row.status] = row.n;
    const [vods, queries, ads, carousel, navAds] = await Promise.all([
      count('SELECT count(*) AS n FROM vods'),
      count('SELECT count(*) AS n FROM queries'),
      count('SELECT count(*) AS n FROM ads'),
      count("SELECT count(*) AS n FROM ads WHERE slot = 'carousel' AND enabled = 1"),
      count("SELECT count(*) AS n FROM ads WHERE slot = 'nav' AND enabled = 1"),
    ]);
    return {
      vods, queries, ads, carousel, navAds, cards,
      cardsTotal: cards.unused + cards.used + cards.disabled,
    };
  }
}
