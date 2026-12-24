// 打包前把主进程和授权相关的脚本混淆（javascript-obfuscator），输出到 build-main/：
// 打包时 build-main/ 里的文件放在 app.asar 根目录（electron-builder 的 files 配置指向这里），源码本身不打进 exe。
// 混淆不能做到不可逆，只是抬高静态分析 / 改代码的门槛；真正的防注册机靠 license.cjs 里的公钥验签（私钥不在 exe 里）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JavaScriptObfuscator from 'javascript-obfuscator';

const here = path.dirname(fileURLToPath(import.meta.url));
const desktop = path.resolve(here, '..');
const out = path.join(desktop, 'build-main');
const files = ['main.cjs', 'license.cjs', 'certs.cjs', 'preload.cjs'];

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const opts = {
  compact: true,
  target: 'node',
  identifierNamesGenerator: 'hexadecimal',
  renameGlobals: false,
  controlFlowFlattening: true,
  controlFlowFlatteningThreshold: 0.75,
  deadCodeInjection: true,
  deadCodeInjectionThreshold: 0.35,
  stringArray: true,
  stringArrayThreshold: 1,
  stringArrayEncoding: ['base64'],
  stringArrayRotate: true,
  stringArrayShuffle: true,
  stringArrayWrappersCount: 2,
  stringArrayWrappersType: 'function',
  splitStrings: true,
  splitStringsChunkLength: 8,
  transformObjectKeys: true,
  unicodeEscapeSequence: false,
  selfDefending: false,
  debugProtection: false,
  disableConsoleOutput: false,
  sourceMap: false,
  seed: 0x5eed1234,
};

for (const f of files) {
  const code = fs.readFileSync(path.join(desktop, f), 'utf8');
  const res = JavaScriptObfuscator.obfuscate(code, opts);
  fs.writeFileSync(path.join(out, f), res.getObfuscatedCode());
  console.log(`混淆 ${f}: ${code.length} → ${res.getObfuscatedCode().length} 字节`);
}
