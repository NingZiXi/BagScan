// 桌面版本地 HTTPS 证书：
//   - 生成一个本地 CA（10 年有效），手机上装一次并信任它，之后打开桌面版的 HTTPS 地址就不再提示“不安全”；
//   - 用这个 CA 给本机签一个服务器证书，SAN 里带上 localhost、主机名和当前所有局域网 IPv4（换 Wi-Fi IP 变了会自动用同一个 CA 重签）。
// 文件存在 userData/https/ 下（ca.key / ca.crt / srv.key / srv.crt / meta.json）。
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const forge = require('node-forge');

/** 本机所有非内网回环的 IPv4（手机连的就是这些） */
function lanIps() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')) out.push(a.address);
    }
  }
  return [...new Set(out)].sort();
}

/** 用 Node 原生生成 RSA 密钥（快）；返回 forge 能用的 PEM（PKCS#1 私钥 + SPKI 公钥） */
function newNodeKey() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  });
  return { pubPem: publicKey, privPem: privateKey };
}

function serial() {
  return '01' + crypto.randomBytes(15).toString('hex');
}

function makeCa() {
  const { pubPem, privPem } = newNodeKey();
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.publicKeyFromPem(pubPem);
  cert.serialNumber = serial();
  cert.validity.notBefore = new Date(Date.now() - 86400000);
  cert.validity.notAfter = new Date(Date.now() + 10 * 365 * 86400000);
  const attrs = [
    { name: 'commonName', value: 'BagScan Local CA' },
    { name: 'organizationName', value: 'BagScan' },
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: 'basicConstraints', cA: true, critical: true },
    { name: 'keyUsage', critical: true, keyCertSign: true, cRLSign: true, digitalSignature: true },
    { name: 'subjectKeyIdentifier' },
  ]);
  cert.sign(forge.pki.privateKeyFromPem(privPem), forge.md.sha256.create());
  return { keyPem: privPem, certPem: forge.pki.certificateToPem(cert), cert };
}

function makeLeaf(caKeyPem, caCert, dns, ips) {
  const { pubPem, privPem } = newNodeKey();
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.publicKeyFromPem(pubPem);
  cert.serialNumber = serial();
  cert.validity.notBefore = new Date(Date.now() - 86400000);
  cert.validity.notAfter = new Date(Date.now() + 397 * 86400000); // 不超过 398 天，iOS 也接受
  cert.setSubject([
    { name: 'commonName', value: 'BagScan Local Server' },
    { name: 'organizationName', value: 'BagScan' },
  ]);
  cert.setIssuer(caCert.subject.attributes);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', critical: true, digitalSignature: true, keyEncipherment: true },
    { name: 'extKeyUsage', serverAuth: true },
    {
      name: 'subjectAltName',
      altNames: [...dns.map((d) => ({ type: 2, value: d })), ...ips.map((ip) => ({ type: 7, ip }))],
    },
  ]);
  cert.sign(forge.pki.privateKeyFromPem(caKeyPem), forge.md.sha256.create());
  return { keyPem: privPem, certPem: forge.pki.certificateToPem(cert) };
}

/**
 * 准备好证书；返回 { key, cert（服务器证书 + CA 链）, caDer（下载给手机安装的根证书）, caPem }。
 * @param {string} dir 证书目录（userData/https）
 */
function ensureCerts(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const F = {
    caKey: path.join(dir, 'ca.key'),
    caCert: path.join(dir, 'ca.crt'),
    srvKey: path.join(dir, 'srv.key'),
    srvCert: path.join(dir, 'srv.crt'),
    meta: path.join(dir, 'meta.json'),
  };
  const read = (p) => {
    try {
      return fs.readFileSync(p, 'utf8');
    } catch {
      return null;
    }
  };

  let caKeyPem = read(F.caKey);
  let caCertPem = read(F.caCert);
  let caCert = null;
  if (caKeyPem && caCertPem) {
    try {
      caCert = forge.pki.certificateFromPem(caCertPem);
    } catch {
      caCert = null;
    }
  }
  if (!caCert) {
    const ca = makeCa();
    caKeyPem = ca.keyPem;
    caCertPem = ca.certPem;
    caCert = ca.cert;
    fs.writeFileSync(F.caKey, caKeyPem);
    fs.writeFileSync(F.caCert, caCertPem);
    try {
      fs.rmSync(F.srvKey);
      fs.rmSync(F.srvCert);
    } catch {
      /* 无旧的 */
    }
  }

  const host = os.hostname();
  const dns = [...new Set(['localhost', host].filter((x) => x && /^[A-Za-z0-9.-]+$/.test(x)))];
  const ips = [...new Set(['127.0.0.1', ...lanIps()])];
  const want = JSON.stringify({ dns, ips });

  let srvKeyPem = read(F.srvKey);
  let srvCertPem = read(F.srvCert);
  let meta = null;
  try {
    meta = JSON.parse(read(F.meta) || 'null');
  } catch {
    meta = null;
  }
  let ok = !!(srvKeyPem && srvCertPem && meta && meta.want === want);
  if (ok) {
    try {
      const c = forge.pki.certificateFromPem(srvCertPem);
      if (c.validity.notAfter.getTime() - Date.now() < 30 * 86400000) ok = false;
    } catch {
      ok = false;
    }
  }
  if (!ok) {
    const leaf = makeLeaf(caKeyPem, caCert, dns, ips);
    srvKeyPem = leaf.keyPem;
    srvCertPem = leaf.certPem;
    fs.writeFileSync(F.srvKey, srvKeyPem);
    fs.writeFileSync(F.srvCert, srvCertPem);
    fs.writeFileSync(F.meta, JSON.stringify({ want }));
  }

  const caDer = Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(caCert)).getBytes(), 'binary');
  return { key: srvKeyPem, cert: srvCertPem + caCertPem, caDer, caPem: caCertPem };
}

module.exports = { ensureCerts, lanIps };
