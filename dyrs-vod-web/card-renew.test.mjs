// 授权码续期与授权码工具函数单测
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextExpiry, DAY_MS, generateCardCode, normalizeCardCode, isValidCardCode, sanitizeRenewDays } from './card-renew.mjs';

const NOW = 1_760_000_000_000;

test('未到期账号：从原到期日叠加续期', () => {
  const account = { permanent: 0, expiresAt: NOW + 10 * DAY_MS };
  assert.equal(nextExpiry(account, 30, NOW), NOW + 40 * DAY_MS);
});

test('已过期账号：从现在起续', () => {
  const account = { permanent: 0, expiresAt: NOW - 5 * DAY_MS };
  assert.equal(nextExpiry(account, 30, NOW), NOW + 30 * DAY_MS);
});

test('无到期时间（未激活）账号：从现在起续', () => {
  const account = { permanent: 0, expiresAt: null };
  assert.equal(nextExpiry(account, 7, NOW), NOW + 7 * DAY_MS);
});

test('永久账号：续期不改变到期时间', () => {
  assert.equal(nextExpiry({ permanent: 1, expiresAt: null }, 30, NOW), null);
  const fixed = { permanent: 1, expiresAt: NOW - DAY_MS };
  assert.equal(nextExpiry(fixed, 30, NOW), NOW - DAY_MS);
});

test('授权码生成：长度与字符集合规、互不相同', () => {
  const codes = new Set();
  for (let i = 0; i < 50; i += 1) {
    const code = generateCardCode();
    assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    codes.add(code);
  }
  assert.ok(codes.size > 45);
});

test('授权码归一化与校验', () => {
  assert.equal(normalizeCardCode(' abcd efgh_ijkl '), 'ABCD-EFGH-IJKL');
  // 幂等：已含分组连字符的输入归一化后不变
  assert.equal(normalizeCardCode('TEST-CODE-1234'), 'TEST-CODE-1234');
  assert.equal(normalizeCardCode(normalizeCardCode('TEST-CODE-1234')), 'TEST-CODE-1234');
  assert.equal(isValidCardCode('ABCD-1234'), true);
  assert.equal(isValidCardCode('abc1'), true);
  assert.equal(isValidCardCode('A1'), false);
  assert.equal(isValidCardCode('含有中文'), false);
});

test('续期天数收敛', () => {
  assert.equal(sanitizeRenewDays(0), 30);
  assert.equal(sanitizeRenewDays(-5), 30);
  assert.equal(sanitizeRenewDays('abc'), 30);
  assert.equal(sanitizeRenewDays(90), 90);
  assert.equal(sanitizeRenewDays(99999), 3650);
  assert.equal(sanitizeRenewDays('15'), 15);
});