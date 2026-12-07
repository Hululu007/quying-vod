// 把 Neon 导出的 CSV 全量备份导入本地 SQLite（dyrs-vod-web/data/catalog.db）
// 用法：node tools/import-neon-csv.mjs [csv目录] [db路径]
// CSV 按列名特征识别目标表（auth_tokens→account_tokens、site_ads→ads、
// device_keys→card_devices、site_settings→settings，live_snapshots 在 catalog 库）
import fs from 'node:fs';
import path from 'node:path';
import { AdminStore } from '../admin-store.mjs';
import { CatalogStore } from '../catalog-store.mjs';

const CSV_DIR = process.argv[2] || '/tmp/neon-csv';
const DB_PATH = process.argv[3] || process.env.VOD_DB_PATH || 'data/catalog.db';

const HEADER_SIGNATURE = [
  [['id', 'username', 'username_key', 'password_hash'], 'accounts'],
  [['token', 'account_id', 'created_at', 'expires_at', 'ua', 'ip'], 'account_tokens'],
  [['token', 'created_at', 'expires_at'], 'admin_sessions'],
  [['id', 'slot', 'title', 'image', 'link', 'sort'], 'ads'],
  [['code', 'device_id', 'first_seen'], 'card_devices'],
  [['id', 'code', 'days', 'status', 'note', 'used_at'], 'card_keys'],
  [['id', 'updated_at', 'payload_json'], 'live_snapshots'],
  [['id', 'pay_id', 'order_id'], 'pay_orders'],
  [['key', 'value'], 'settings'],
];

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field); field = '';
    } else if (ch === '\n') {
      row.push(field); field = '';
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
    } else if (ch !== '\r') {
      field += ch;
    }
  }
  if (field !== '' || row.length) { row.push(field); if (row.some((c) => c !== '')) rows.push(row); }
  return rows;
}

function loadCsv(dir, filename) {
  const text = fs.readFileSync(path.join(dir, filename), 'utf8');
  const rows = parseCsv(text);
  if (!rows.length) return null;
  return { header: rows[0].map((h) => h.trim()), dataRows: rows.slice(1) };
}

const files = fs.readdirSync(CSV_DIR).filter((f) => f.endsWith('.csv'));
const byTable = {};
for (const f of files) {
  const parsed = loadCsv(CSV_DIR, f);
  if (!parsed) continue;
  const sig = HEADER_SIGNATURE.find(([cols, tableName]) => cols.every((c) => parsed.header.includes(c)));
  if (!sig) { console.log(`  WARN: cannot identify table for ${f}`); continue; }
  byTable[sig[1]] = parsed;
}

const store = new AdminStore(DB_PATH, { initialPassword: undefined });
const catalog = new CatalogStore(DB_PATH);

function importTable(db, table, rows) {
  const info = db.prepare(`PRAGMA table_info(${table})`).all();
  const cols = info.map((c) => c.name);
  if (!rows.length) { console.log(`  ${table}: 0 rows (empty, skip)`); return; }
  const colList = cols.join(', ');
  const values = cols.map(() => '?').join(', ');
  const reorder = rows.map((r) => {
    return cols.map((c) => {
      const v = r[c];
      if (v === undefined || v === null) return null;
      if (c === 'email_key' && v === '') return null;
      if ((c === 'account_id' || c === 'expires_at' || c === 'used_at' || c === 'last_login_at') && v === '') return null;
      return v;
    });
  });
  const insert = db.prepare(`INSERT OR REPLACE INTO ${table} (${colList}) VALUES (${values})`);
  db.transaction(() => {
    for (const row of reorder) insert.run(...row);
  })();
  console.log(`  ${table}: ${reorder.length} rows imported`);
}

console.log(`Importing CSVs from ${CSV_DIR} into ${DB_PATH}`);
const order = ['accounts', 'account_tokens', 'card_devices', 'card_keys', 'ads', 'settings', 'admin_sessions', 'pay_orders', 'live_snapshots'];
for (const target of order) {
  const db = target === 'live_snapshots' ? catalog.db : store.db;
  db.exec(`DELETE FROM ${target}`);
}
for (const target of order) {
  const db = target === 'live_snapshots' ? catalog.db : store.db;
  const src = byTable[target];
  if (!src) { console.log(`  ${target}: no source CSV`); continue; }
  importTable(db, target, src.dataRows.map((r) => {
    const obj = {};
    src.header.forEach((h, i) => { obj[h] = r[i]; });
    return obj;
  }));
}

console.log('\nDONE');

// usage
// node tools/import-neon-csv.mjs [csv目录] [db路径]