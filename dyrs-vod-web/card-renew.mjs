// 授权码续期计算：新增授权码时推演账号新的到期时间。
// 两个存储实现（PostgreSQL / SQLite）共用，保证行为完全一致。
export const DAY_MS = 86400000;

/**
 * 添加一张授权码后，账号的新到期时间。
 * 规则：
 * - 永久账号（permanent）永不到期，原样返回；
 * - 已过期账号从“现在”起续，未过期账号从“原到期日”起续（叠加不浪费剩余天数）；
 * - 返回新的 expires_at（epoch ms）。
 */
export function nextExpiry(account, days, nowMs) {
  const permanent = Number(account?.permanent) === 1;
  if (permanent) return account?.expiresAt == null ? null : Number(account.expiresAt);
  const base = Math.max(Number(account?.expiresAt) || 0, Number(nowMs) || 0);
  return base + Math.max(0, Math.trunc(Number(days) || 0)) * DAY_MS;
}

/**
 * 随机授权码：去掉易混淆字符（0/O、1/I/L），默认 3-4-3 分组便于人工抄录。
 */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function generateCardCode(groups = [4, 4, 4], cryptoObj = globalThis.crypto) {
  const bytes = new Uint8Array(groups.reduce((sum, len) => sum + len, 0));
  cryptoObj.getRandomValues(bytes);
  let index = 0;
  return groups
    .map((len) => Array.from(bytes.slice(index, (index += len)), (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join(''))
    .join('-');
}

/** 人工录入的授权码归一化：只保留字母数字，每 4 位插分组连字符（幂等）。 */
export function normalizeCardCode(value) {
  const compact = String(value == null ? '' : value).toUpperCase().replace(/[^A-Z0-9]/g, '');
  return compact.replace(/(.{4})(?=.)/g, '$1-');
}

/** 授权码格式校验：4-64 位字母数字（可含分组连字符），大小写不敏感。 */
export function isValidCardCode(value) {
  return /^[A-Z0-9]{4,64}$/.test(String(value || '').toUpperCase().replace(/-/g, ''));
}

/** 续期天数：1–3650 天，超出范围按边界收敛，非数字回落默认 30。 */
export function sanitizeRenewDays(value) {
  const days = Math.trunc(Number(value));
  if (!Number.isFinite(days) || days <= 0) return 30;
  return Math.min(3650, days);
}