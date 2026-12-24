// 自检：授权码生成器（tools/license-gen.html，Ed25519 私钥签名）和软件里的校验（license.cjs，公钥验签）一致；
// 试用期（30 天）/ 激活 / 授权有效期 / 防回拨逻辑正常。用法：node scripts/check-license.cjs
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { createLicense, machineCode, verifyLicense, parseLicense, licensePayload, legacyPayload, base32Encode, TRIAL_DAYS } = require('../license.cjs');

assert.strictEqual(TRIAL_DAYS, 30, '试用期应为 30 天（一个月）');

const root = path.resolve(__dirname, '..');
const keyFile = path.join(root, 'tools', 'license-private.pem');
const priv = crypto.createPrivateKey({ key: fs.readFileSync(keyFile, 'utf8'), format: 'pem', type: 'pkcs8' });

/** 和生成器一样的文本格式：8 位十六进制到期时间 + base32(64 字节签名)，每 4 位一组 */
function makeCode(mc, exp) {
  const e = Math.max(0, Math.floor(Number(exp) || 0));
  const expHex = e.toString(16).toUpperCase().padStart(8, '0');
  const sig = crypto.sign(null, Buffer.from(licensePayload(mc, e)), priv);
  return (expHex + base32Encode(sig)).match(/.{1,4}/g).join('-');
}
function makeLegacyCode(mc) {
  const sig = crypto.sign(null, Buffer.from(legacyPayload(mc)), priv);
  return base32Encode(sig).match(/.{1,4}/g).join('-');
}

// 1. 生成器 HTML 用内置私钥签出来的注册码，和软件里公钥验签一致（永久 / 有期限）
const html = fs.readFileSync(path.join(root, 'tools', 'license-gen.html'), 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
const els = {};
const getEl = (id) => (els[id] ??= { value: id === 'dur' ? '30' : '', textContent: '', style: {}, addEventListener() {} });
const sb = {
  document: { getElementById: getEl },
  atob: (s) => Buffer.from(s, 'base64').toString('binary'),
  Uint8Array,
  Float64Array,
  DataView,
  Math,
  String,
  RegExp,
  Number,
  Date,
  isNaN,
  console,
};
sb.self = sb;
vm.createContext(sb);
for (const s of scripts) vm.runInContext(s, sb);
const mc = 'TG3N-72EK-LVTK';
const exp30 = 1900000000;
assert.strictEqual(sb.licenseCode(mc, 0), makeCode(mc, 0), 'permanent code mismatch');
assert.strictEqual(sb.licenseCode(mc, exp30), makeCode(mc, exp30), 'timed code mismatch');
assert.strictEqual(verifyLicense(sb.licenseCode(mc, 0), mc), true);
assert.strictEqual(verifyLicense(sb.licenseCode(mc, exp30), mc), true);
assert.deepStrictEqual(parseLicense(sb.licenseCode(mc, exp30), mc), { exp: exp30 });
assert.deepStrictEqual(parseLicense(sb.licenseCode(mc, 0), mc), { exp: 0 });
// 改到期时间前缀 / 改签名 / 换机器码 → 失败
const good = makeCode(mc, exp30).replace(/-/g, '');
const tamperedExp = ('FFFFFFFF' + good.slice(8)).match(/.{1,4}/g).join('-');
assert.strictEqual(verifyLicense(tamperedExp, mc), false, 'expiry tamper accepted');
assert.strictEqual(verifyLicense(good.slice(0, -1) + (good.endsWith('A') ? 'B' : 'A'), mc), false, 'signature tamper accepted');
assert.strictEqual(verifyLicense(good, 'AAAA-BBBB-CCCC'), false, 'wrong machine accepted');
assert.strictEqual(verifyLicense('XXXX-XXXX', mc), false);
// 旧版（1.0.6，不带期限）的码仍认，按永久处理
assert.strictEqual(verifyLicense(makeLegacyCode(mc), mc), true);
assert.deepStrictEqual(parseLicense(makeLegacyCode(mc), mc), { exp: 0 });
console.log('ed25519 generator/verifier ok, code length', good.length);

// 2. 试用期（30 天）/ 激活 / 到期 / 防回拨 / 防删
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rf-lic-'));
let now = 1700000000000;
const abs = () => ({ userData: path.join(tmp, 'u'), localData: path.join(tmp, 'l'), now: () => now, rawId: () => 'test-guid-1234', skipRegistry: true });
const m2 = machineCode('test-guid-1234');
const DAY = 86400000;
let lic = createLicense(abs());
assert.strictEqual(lic.info().state, 'trial');
assert.strictEqual(lic.info().machineCode, m2);
now += 29 * DAY;
assert.strictEqual(createLicense(abs()).info().state, 'trial', '29 天应在试用期内');
now += 2 * DAY; // 31 天
assert.strictEqual(createLicense(abs()).info().state, 'expired', '31 天应到期');
now -= 20 * DAY; // 回拨系统时间没用
assert.strictEqual(createLicense(abs()).info().state, 'expired');
now += 20 * DAY;
fs.rmSync(path.join(tmp, 'u'), { recursive: true, force: true }); // 删一份存储没用
assert.strictEqual(createLicense(abs()).info().state, 'expired');
lic = createLicense(abs());
assert.strictEqual(lic.activate('AAAA-BBBB-CCCC-DDDD').ok, false);
assert.strictEqual(lic.activate('AAAA-BBBB-CCCC-DDDD').error, 'invalid');
assert.strictEqual(lic.info().state, 'expired');

// 有期限的注册码：激活成功，过期后变为授权到期（不回落到试用）
const expAt = Math.floor(now / 1000) + 30 * 86400;
const code30 = makeCode(m2, expAt);
assert.strictEqual(lic.activate(code30.replace(/-/g, '').toLowerCase()).ok, true);
let inf = lic.info();
assert.strictEqual(inf.state, 'licensed');
assert.strictEqual(inf.expiresAt, expAt * 1000);
assert.strictEqual(createLicense(abs()).info().state, 'licensed');
now += 31 * DAY;
inf = createLicense(abs()).info();
assert.strictEqual(inf.state, 'expired', '授权过期后应要求重新激活');
assert.strictEqual(inf.licenseExpired, true);
now -= 10 * DAY; // 回拨不能续期
assert.strictEqual(createLicense(abs()).info().state, 'expired');

// 已经过期的注册码不能激活
now += 10 * DAY;
const oldCode = makeCode(m2, Math.floor(now / 1000) - 100);
const r = lic.activate(oldCode);
assert.deepStrictEqual(r, { ok: false, error: 'expired' });

// 永久注册码：一直有效
const perm = makeCode(m2, 0);
assert.strictEqual(lic.activate(perm).ok, true);
inf = lic.info();
assert.strictEqual(inf.state, 'licensed');
assert.strictEqual(inf.expiresAt, null);
now += 3650 * DAY;
assert.strictEqual(createLicense(abs()).info().state, 'licensed');

// 新用户：一开始就能激活带期限的码
fs.rmSync(tmp, { recursive: true, force: true });
now = 1800000000000;
lic = createLicense(abs());
assert.strictEqual(lic.info().state, 'trial');
const exp2 = Math.floor(now / 1000) + 90 * 86400;
assert.strictEqual(lic.activate(makeCode(m2, exp2)).ok, true);
assert.strictEqual(lic.info().state, 'licensed');
assert.strictEqual(lic.info().expiresAt, exp2 * 1000);
fs.rmSync(tmp, { recursive: true, force: true });
console.log('license logic ok (trial 30 days, timed licenses, permanent)');
