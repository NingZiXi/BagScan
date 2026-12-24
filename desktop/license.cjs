// BagScan 桌面版试用 / 授权（离线，非对称签名）：
//   - 首次运行起 180 天试用期，平时不提示；到期且没激活就只显示授权页（机器码 + 填注册码）。
//   - 机器码：Windows MachineGuid 做 HMAC → 12 位（XXXX-XXXX-XXXX）。
//   - 注册码：作者用私钥（tools/license-private.pem，只在授权码生成器里）对
//       "bagscan-license-v1|" + 机器码 的 Ed25519 签名（64 字节 → base32 103 位）；
//     软件里只放公钥（PUBLIC_KEY_PEM），解开 exe 也拿不到私钥，做不出通用注册机。
//   - 试用记录写三处（userData/state.dat、%LOCALAPPDATA%/BagScan/state.dat、注册表 HKCU\Software\BagScan），
//     合并时取最早的开始时间和最大的最后在线时间：删掉其中一个文件、或把系统时间往回调，都不能延长试用。
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const TRIAL_DAYS = 30;
const DAY = 86400000;
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEA1hV5yh5peIhso8XdpsO1cRUkGjcIFkSyxI9PSmyWbJc=
-----END PUBLIC KEY-----`;
const PUBLIC_KEY = crypto.createPublicKey(PUBLIC_KEY_PEM);

function base32Encode(buf) {
  let out = '';
  let value = 0;
  let bits = 0;
  for (let i = 0; i < buf.length; i++) {
    value = ((value << 8) | buf[i]) & 0x1fff;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(str) {
  const out = [];
  let value = 0;
  let bits = 0;
  for (const ch of str) {
    const idx = B32.indexOf(ch);
    if (idx < 0) return null;
    value = ((value << 5) | idx) & 0x1fff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

/** 去掉分隔符转大写：输入 "xxxx-xxxx..." 和 "XXXXXXXX..." 一样 */
const normCode = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const group = (s, n) => s.match(new RegExp(`.{1,${n}}`, 'g'))?.join('-') ?? s;

/** 本机原始标识：Windows 安装的 MachineGuid（读不到就用主机名兜底） */
function rawMachineId() {
  try {
    const out = execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'], {
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const m = out.match(/MachineGuid\s+REG_SZ\s+([0-9a-fA-F-]+)/);
    if (m) return m[1].trim();
  } catch {
    /* 读不到注册表就用兜底 */
  }
  return `${os.hostname()}|${os.platform()}|${os.arch()}`;
}

function machineCode(raw = rawMachineId()) {
  const h = crypto.createHmac('sha256', 'bagscan-machine-code-v1').update(String(raw)).digest();
  return group(base32Encode(h).slice(0, 12), 4);
}

/** 到期时间（unix 秒，0 = 永久），容错成非负整数 */
const normalizeExp = (exp) => {
  const n = Number(exp);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
};

/**
 * 被签名的原文（和 tools/license-gen.html 一致）：
 *   v2（带授权期限）：bagscan-license-v2|<机器码>|<到期 unix 秒，0 = 永久>
 *   v1（1.0.6 旧码，不带期限）：bagscan-license-v1|<机器码>
 * 注册码文本 = 到期时间 8 位十六进制 + base32(64 字节签名)（共 111 位，显示时每 4 位一组）。
 * 到期时间参与签名，改成别的日期验签就失败。
 */
const licensePayload = (mc, exp = 0) => `bagscan-license-v2|${normCode(mc)}|${normalizeExp(exp)}`;
const legacyPayload = (mc) => 'bagscan-license-v1|' + normCode(mc);

/** 解析并验签注册码：有效返回 { exp }（到期 unix 秒，0 = 永久），无效返回 null */
function parseLicense(code, mc) {
  const clean = String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  try {
    if (clean.length === 111) {
      const expHex = clean.slice(0, 8);
      if (/^[0-9A-F]{8}$/.test(expHex)) {
        const exp = parseInt(expHex, 16);
        const sig = base32Decode(clean.slice(8));
        if (sig && sig.length === 64 && crypto.verify(null, Buffer.from(licensePayload(mc, exp), 'utf8'), PUBLIC_KEY, sig)) return { exp };
      }
    }
    // 兼容旧版（1.0.6）：103 位 base32 签名，永久
    const sig = base32Decode(clean);
    if (sig && sig.length === 64 && crypto.verify(null, Buffer.from(legacyPayload(mc), 'utf8'), PUBLIC_KEY, sig)) return { exp: 0 };
  } catch {
    /* 格式不对返回 null */
  }
  return null;
}

/** 校验注册码（不管是否已过到期时间） */
function verifyLicense(code, mc) {
  return !!parseLicense(code, mc);
}

const encode = (obj) => Buffer.from('rf1:' + JSON.stringify(obj), 'utf8').toString('base64');
function decode(s) {
  try {
    const t = Buffer.from(String(s).trim(), 'base64').toString('utf8');
    if (!t.startsWith('rf1:')) return null;
    const o = JSON.parse(t.slice(4));
    if (!o || typeof o.first !== 'number' || typeof o.last !== 'number') return null;
    return o;
  } catch {
    return null;
  }
}

/**
 * @param {{ userData: string, localData: string, regKey?: string, now?: () => number, rawId?: () => string, skipRegistry?: boolean }} opts
 */
function createLicense(opts) {
  const nowFn = opts.now ?? (() => Date.now());
  const rawId = opts.rawId ?? rawMachineId;
  const regKey = opts.regKey ?? 'HKCU\\Software\\BagScan';
  const files = [path.join(opts.userData, 'state.dat'), path.join(opts.localData, 'state.dat')];
  const mc = () => machineCode(rawId());

  const regGet = () => {
    if (opts.skipRegistry) return null;
    try {
      const out = execFileSync('reg', ['query', regKey, '/v', 'State'], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      const m = out.match(/State\s+REG_SZ\s+(.+)/);
      return m ? m[1].trim() : null;
    } catch {
      return null;
    }
  };
  const regSet = (rec) => {
    if (opts.skipRegistry) return;
    try {
      execFileSync('reg', ['add', regKey, '/v', 'State', '/t', 'REG_SZ', '/d', encode(rec), '/f'], { windowsHide: true, stdio: 'ignore' });
    } catch {
      /* 写不了注册表就只靠文件 */
    }
  };

  function load() {
    const recs = [];
    for (const p of files) {
      try {
        const r = decode(fs.readFileSync(p, 'utf8'));
        if (r) recs.push(r);
      } catch {
        /* 没有 / 坏了 */
      }
    }
    const r = decode(regGet());
    if (r) recs.push(r);
    if (!recs.length) return null;
    const first = Math.min(...recs.map((x) => x.first));
    const last = Math.max(...recs.map((x) => x.last));
    const m = mc();
    let license = null;
    let exp = null;
    for (const x of recs) {
      if (typeof x.license !== 'string') continue;
      const info = parseLicense(x.license, m);
      if (!info) continue;
      // 多份记录里都有有效注册码时：永久优先，否则取到期最晚的
      const score = info.exp === 0 ? Infinity : info.exp;
      const oldScore = exp === null ? -1 : exp === 0 ? Infinity : exp;
      if (score > oldScore) {
        license = x.license;
        exp = info.exp;
      }
    }
    return { first, last, license, exp };
  }

  function save(rec) {
    const text = encode(rec);
    for (const p of files) {
      try {
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, text);
      } catch {
        /* 某一处写不了不影响其他地方 */
      }
    }
    regSet(rec);
  }

  function current() {
    const now = nowFn();
    let rec = load();
    if (!rec) rec = { first: now, last: now, license: null, exp: null };
    const eff = Math.max(now, rec.last); // 系统时间往回调了：按见过的最大时间算，不能延长试用 / 授权期
    const hasLicense = !!rec.license;
    const licExpired = hasLicense && rec.exp !== 0 && eff > rec.exp * 1000;
    const licensed = hasLicense && !licExpired;
    const trialExpired = !hasLicense && eff - rec.first >= TRIAL_DAYS * DAY;
    const expired = licExpired || trialExpired;
    save({ first: rec.first, last: eff, license: rec.license });
    return {
      state: licensed ? 'licensed' : expired ? 'expired' : 'trial',
      machineCode: mc(),
      licensed,
      expired,
      licenseExpired: licExpired,
      expiresAt: hasLicense && rec.exp !== 0 ? rec.exp * 1000 : null,
    };
  }

  return {
    machineCode: mc,
    /** 给渲染进程：{ state, machineCode, licenseExpired?, expiresAt? } */
    info() {
      const s = current();
      const out = { state: s.state, machineCode: s.machineCode };
      if (s.licenseExpired) out.licenseExpired = true;
      if (s.state === 'licensed') out.expiresAt = s.expiresAt; // null = 永久
      return out;
    },
    /** 填注册码激活；验签通过且没过期就把注册码记到三处存储里，返回 { ok: true } */
    activate(code) {
      const m = mc();
      const parsed = parseLicense(code, m);
      if (!parsed) return { ok: false, error: 'invalid' };
      const now = nowFn();
      if (parsed.exp !== 0 && now > parsed.exp * 1000) return { ok: false, error: 'expired' };
      const clean = String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      let rec = load();
      if (!rec) rec = { first: now, last: now, license: null };
      save({ first: rec.first, last: Math.max(now, rec.last), license: clean });
      return { ok: true, expiresAt: parsed.exp === 0 ? null : parsed.exp * 1000 };
    },
  };
}

module.exports = { createLicense, machineCode, licensePayload, legacyPayload, parseLicense, verifyLicense, base32Encode, base32Decode, normCode, TRIAL_DAYS };
