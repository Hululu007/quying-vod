// 狐狸聚合登录回归：provider 白名单、绑定式账号策略、start/callback 流程、前端入口。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const server = fs.readFileSync(new URL('./server.mjs', import.meta.url), 'utf8');
const admin = fs.readFileSync(new URL('./admin-store.mjs', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('./public/app.js', import.meta.url), 'utf8');
const styles = fs.readFileSync(new URL('./public/styles.css', import.meta.url), 'utf8');
const index = fs.readFileSync(new URL('./public/index.html', import.meta.url), 'utf8');

test('聚合登录配置项与渠道白名单齐全', () => {
  assert.match(server, /FOXCCS_APPID/);
  assert.match(server, /FOXCCS_APPKEY/);
  assert.match(server, /FOXCCS_BASE/);
  assert.match(server, /FOXCCS_TYPES/);
  // 旧版聚合登录的 AGG_* 变量可能仍留在 Worker 上，必须继续读取，否则升级后入口消失。
  assert.match(server, /ENV\.FOXCCS_APPID \|\| ENV\.AGG_APPID/);
  assert.match(server, /ENV\.FOXCCS_APPKEY \|\| ENV\.AGG_APPKEY/);
  for (const type of ['qq', 'wx', 'sina', 'baidu', 'douyin', 'gitee', 'github']) {
    assert.match(server, new RegExp(`${type}: '[^']+'`), `缺少渠道 ${type}`);
  }
  // 渠道白名单必须过滤非法值，不能把任意 type 透传给平台。
  assert.match(server, /\.filter\(\(t\) => FOXCCS_TYPE_LABELS\[t\]\)/);
  assert.match(server, /foxccsConfigured\(\)/);
});

test('providers 接口返回聚合登录开关与渠道清单', () => {
  assert.match(server, /foxccs: types\.length > 0/);
  assert.match(server, /foxccsTypes: types\.map\(\(type\) => \(\{ type, label: FOXCCS_TYPE_LABELS\[type\] \}\)\)/);
});

test('start 流程：取授权地址、下发 nonce Cookie、只接受 https 跳转', () => {
  assert.match(server, /act: 'login', type, redirect_uri: foxccsRedirectUri\(req\)/);
  assert.match(server, /Set-Cookie': foxccsCookie\(req, `\$\{type\}:\$\{bind \? 1 : 0\}:\$\{nonce\}`, 600\)/);
  assert.match(server, /if \(!\/\^https:\\\/\\\/\/i\.test\(target\)\)/);
  // 绑定模式必须先有本站会话。
  assert.match(server, /bind = url\.searchParams\.get\('bind'\) === '1'[\s\S]{0,300}accountFromToken/);
});

test('callback 流程：校验 nonce、换 social_uid、绑定或登录', () => {
  assert.match(server, /act: 'callback', type, code/);
  assert.match(server, /const subject = String\(data\.social_uid \|\| ''\)\.trim\(\)/);
  assert.match(server, /const provider = `foxccs_\$\{type\}`/);
  // 绑定模式写绑定表，普通模式首次登录自动建号并绑定（平台不提供邮箱）。
  assert.match(server, /bindOAuthAccount\(\{ provider, subject, email: '', accountId: account\.id \}\)/);
  assert.match(server, /loginOAuthAccount\(\{[\s\S]{0,200}autoProvision: true/);
  assert.doesNotMatch(server, /oauth_error=not_bound/);
});

test('绑定列表与解绑接口只作用于当前账号', () => {
  assert.match(server, /\/api\/auth\/oauth\/bindings[\s\S]{0,400}listOAuthBindings\(account\.id\)/);
  assert.match(server, /\/api\/auth\/oauth\/unbind[\s\S]{0,600}unbindOAuthAccount\(\{[\s\S]{0,200}accountId: account\.id/);
  // 存储层解绑 SQL 必须带 account_id 归属条件，避免越权删除他人绑定。
  assert.match(admin, /DELETE FROM account_oauth WHERE provider = \? AND subject = \? AND account_id = \?/);
});

test('存储层支持 foxccs 渠道且绑定冲突会报错', () => {
  assert.match(admin, /\^foxccs_\[a-z0-9\]\{1,16\}\$/);
  assert.match(admin, /OAUTH_ALREADY_BOUND/);
  assert.match(admin, /findOAuthAccount\(provider, subject\)/);
  assert.match(admin, /listOAuthBindings\(accountId\)/);
  assert.match(admin, /unbindOAuthAccount\(\{ provider, subject, accountId \}/);
  // 无邮箱的第三方身份首次登录要能自动建号。
  assert.match(admin, /_provisionOAuthAccount\(/);
  assert.match(admin, /autoProvision = false/);
});

test('Postgres 存储与 SQLite 白名单同步实现绑定方法', () => {
  const pg = fs.readFileSync(new URL('./pg-store.mjs', import.meta.url), 'utf8');
  const dbLayer = fs.readFileSync(new URL('./db-layer.mjs', import.meta.url), 'utf8');
  assert.match(pg, /function oauthProviderKey\(value\)/);
  assert.match(pg, /async findOAuthAccount\(provider, subject\)/);
  assert.match(pg, /async bindOAuthAccount\(\{ provider, subject, email = '', accountId \}/);
  assert.match(pg, /async listOAuthBindings\(accountId\)/);
  assert.match(pg, /async unbindOAuthAccount\(\{ provider, subject, accountId \}/);
  assert.match(pg, /OAUTH_ALREADY_BOUND/);
  assert.match(pg, /async _provisionOAuthAccount\(/);
  assert.match(pg, /autoProvision = false/);
  // 并发首次登录时靠唯一键回读，避免重复建号。
  assert.match(pg, /ON CONFLICT \(provider, subject\) DO NOTHING RETURNING account_id/);
  // SQLite 降级走 ADMIN_METHODS 白名单，漏登记会让接口直接 500。
  assert.match(dbLayer, /'findOAuthAccount', 'bindOAuthAccount', 'listOAuthBindings', 'unbindOAuthAccount'/);
});

test('前端渲染聚合登录按钮与账号绑定面板', () => {
  assert.match(app, /foxccsTypes/);
  assert.match(app, /\/api\/auth\/oauth\/foxccs\/start\?type=/);
  assert.match(app, /&bind=1/);
  assert.match(app, /\/api\/auth\/oauth\/bindings/);
  assert.match(app, /\/api\/auth\/oauth\/unbind/);
  assert.match(app, /oauthBindingsBlock\(\)/);
  // 错误码文案覆盖未绑定、已绑定他人、未登录三类。
  for (const key of ['not_bound', 'already_bound', 'login_required']) {
    assert.match(app, new RegExp(`${key}: '[^']+'`), `缺少错误文案 ${key}`);
  }
  assert.match(app, /oauthOk === 'bound'/);
  assert.match(styles, /\.oauth-mark\.foxccs/);
  assert.match(styles, /\.oauth-row\.foxccs-row/);
  assert.match(styles, /\.acct-bind-row/);
});

test('存储层绑定/冲突/解绑全链路（SQLite 实测）', async () => {
  const { AdminStore } = await import('./admin-store.mjs');
  const fsMod = await import('node:fs');
  const osMod = await import('node:os');
  const pathMod = await import('node:path');
  const dir = fsMod.mkdtempSync(pathMod.join(osMod.tmpdir(), 'qy-foxccs-'));
  const store = new AdminStore(pathMod.join(dir, 'test.db'), { initialPassword: 'admin123' });
  try {
    const alice = store.createAccount({ username: 'alice', password: 'alice123456', days: 30 });
    const bob = store.createAccount({ username: 'bob', password: 'bob123456', days: 30 });

    // 绑定并可按身份找回
    store.bindOAuthAccount({ provider: 'foxccs_qq', subject: 'UID-A', accountId: alice.id });
    assert.equal(store.findOAuthAccount('foxccs_qq', 'UID-A').id, alice.id);
    assert.equal(store.findOAuthAccount('foxccs_wx', 'UID-A'), null);

    // 同一账号重复绑定是幂等的
    store.bindOAuthAccount({ provider: 'foxccs_qq', subject: 'UID-A', accountId: alice.id });
    assert.equal(store.listOAuthBindings(alice.id).length, 1);

    // 已绑到别人的身份不能再绑定
    assert.throws(
      () => store.bindOAuthAccount({ provider: 'foxccs_qq', subject: 'UID-A', accountId: bob.id }),
      (error) => error.code === 'OAUTH_ALREADY_BOUND',
    );

    // 已绑定身份可免邮箱登录（聚合登录无邮箱）
    const login = store.loginOAuthAccount({ provider: 'foxccs_qq', subject: 'UID-A' });
    assert.equal(login.account.id, alice.id);
    assert.ok(login.token);

    // 跨账号解绑被拒绝；本人解绑成功
    assert.throws(() => store.unbindOAuthAccount({ provider: 'foxccs_qq', subject: 'UID-A', accountId: bob.id }));
    store.unbindOAuthAccount({ provider: 'foxccs_qq', subject: 'UID-A', accountId: alice.id });
    assert.equal(store.findOAuthAccount('foxccs_qq', 'UID-A'), null);
    assert.equal(store.listOAuthBindings(alice.id).length, 0);

    // 非法 provider 直接拒绝
    assert.throws(() => store.bindOAuthAccount({ provider: 'evil', subject: 'X', accountId: alice.id }));

    // 未绑定的第三方身份首次登录：自动建号并绑定
    const created = store.loginOAuthAccount({ provider: 'foxccs_wx', subject: 'UID-NEW', autoProvision: true });
    assert.ok(created.token);
    assert.ok(created.account.id);
    assert.equal(store.findOAuthAccount('foxccs_wx', 'UID-NEW').id, created.account.id);
    // 自动建号给 7 天体验时长
    const trialMs = created.account.expiresAt - Date.now();
    assert.ok(trialMs > 6 * 86400000 && trialMs <= 7 * 86400000, `体验时长应为 7 天，实际 ${trialMs}ms`);
    // 再次登录复用同一账号，不重复建号
    const again = store.loginOAuthAccount({ provider: 'foxccs_wx', subject: 'UID-NEW', autoProvision: true });
    assert.equal(again.account.id, created.account.id);
    // 同渠道不同 UID 是不同账号
    const other = store.loginOAuthAccount({ provider: 'foxccs_wx', subject: 'UID-OTHER', autoProvision: true });
    assert.notEqual(other.account.id, created.account.id);
    // 未开启 autoProvision 时仍然拒绝无邮箱登录
    assert.throws(
      () => store.loginOAuthAccount({ provider: 'foxccs_sina', subject: 'UID-X' }),
      (error) => error.code === 'OAUTH_NO_EMAIL',
    );
  } finally {
    try { store.db.close(); } catch { /* ignore */ }
    fsMod.rmSync(dir, { recursive: true, force: true });
  }
});

test('静态资源版本串随前端改动更新', () => {
  assert.match(index, /app\.js\?v=20261213h/);
  assert.match(index, /styles\.css\?v=20261213d/);
});
