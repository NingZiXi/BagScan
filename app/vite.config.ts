import { defineConfig, type Plugin } from 'vite';
import preact from '@preact/preset-vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import { createLanRelay } from './lan/relay.mjs';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
/** 版本号：桌面版和插件同一个版本，以插件的 extension.json 为准（设置 → 关于里显示） */
const APP_VERSION = (JSON.parse(readFileSync(here('../plugins/jlceda/extension.json'), 'utf8')) as { version: string }).version;

/**
 * 文字识别用的 onnxruntime-web 运行时（wasm 约 15MB）不进仓库：
 * 开发时直接从 node_modules 提供，构建时复制到 ocr/ort/。只在用户第一次用文字识别时才下载。
 */
const ORT_FILES = ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'];
const ortDir = here('./node_modules/onnxruntime-web/dist/');
function ortRuntime(): Plugin {
  return {
    name: 'bagscan-ort-runtime',
    configureServer(server) {
      server.middlewares.use('/ocr/ort/', (req, res, next) => {
        const f = (req.url ?? '').slice(1).split('?')[0];
        if (!ORT_FILES.includes(f)) return next();
        res.setHeader('Content-Type', f.endsWith('.wasm') ? 'application/wasm' : 'text/javascript');
        createReadStream(ortDir + f).pipe(res);
      });
    },
    generateBundle() {
      for (const f of ORT_FILES) this.emitFile({ type: 'asset', fileName: `ocr/ort/${f}`, source: readFileSync(ortDir + f) });
    },
  };
}

/** onnxruntime-web 自带的 new URL('ort-wasm…wasm') 会让 Worker 构建再打一份 15MB 的 wasm；运行时走 ocr/ort/，这份用不到 */
function dropBundledOrt(): Plugin {
  return {
    name: 'bagscan-drop-bundled-ort',
    generateBundle(_, bundle) {
      for (const k of Object.keys(bundle)) if (/(^|\/)ort-wasm[^/]*\.wasm$/.test(k) && !k.startsWith('ocr/')) delete bundle[k];
    },
  };
}

/** 实时扫码页：脚本和样式都并进 index.html（官网在国内很慢，少一次请求就少等几秒），识别程序单独放 */
function scanPage(): Plugin {
  return {
    name: 'bagscan-scan-page',
    enforce: 'post',
    generateBundle(_, bundle) {
      this.emitFile({ type: 'asset', fileName: 'zxing_reader.wasm', source: readFileSync(here('./node_modules/zxing-wasm/dist/reader/zxing_reader.wasm')) });
      const html = bundle['index.html'] as { source: string };
      const inline = (kind: 'script' | 'style', tag: RegExp, open: string) => {
        const [key, f] = Object.entries(bundle).find(([k]) => k.endsWith(kind === 'script' ? 'index.js' : '.css'))!;
        const code = String(f.type === 'chunk' ? f.code : f.source).replace(/<\/(script|style)/g, '<\\/$1');
        html.source = html.source
          .replace(tag, '')
          .replace(kind === 'script' ? '</body>' : '</head>', () => `<${open}>${code}</${kind}>\n${kind === 'script' ? '</body>' : '</head>'}`)
          .replace(`{${kind}}`, `'sha256-${createHash('sha256').update(code).digest('base64')}'`);
        delete bundle[key];
      };
      inline('script', /<script type="module"[^>]*><\/script>/, 'script type="module"');
      inline('style', /<link rel="stylesheet"[^>]*>/, 'style');
    },
  };
}

/** 手机扫码传照片的局域网中转（开发服务器和 vite preview 里也能用；正式用法见 lan/serve.mjs） */
function lanRelay(): Plugin {
  let port = 5180;
  const relay = createLanRelay({ port: () => port });
  return {
    name: 'bagscan-lan-relay',
    configureServer(server) {
      server.httpServer?.once('listening', () => {
        const a = server.httpServer?.address();
        if (a && typeof a === 'object') port = a.port;
      });
      server.middlewares.use((req, res, next) => relay(req, res, next));
    },
    configurePreviewServer(server) {
      server.httpServer?.once('listening', () => {
        const a = server.httpServer?.address();
        if (a && typeof a === 'object') port = a.port;
      });
      server.middlewares.use((req, res, next) => relay(req, res, next));
    },
  };
}

export default defineConfig(({ mode }) => {
  // --mode eda：嘉立创EDA 扩展面板用的单文件构建。
  // 面板只加载 HTML 本身及其直接引用的文件（不递归），所以 JS/CSS/Worker/wasm 全部内联进一个 index.html，
  // 直接输出到扩展的 iframe 目录。文字识别（模型 + 运行时约 30MB）暂不进面板。
  const eda = mode === 'eda';
  // --mode scan：官网上的实时扫码页（/scan/），手机页面打开它来用摄像头，见 src/lib/scanLink.ts
  if (mode === 'scan')
    return {
      root: here('./scan'),
      plugins: [scanPage()],
      base: './',
      resolve: { alias: [{ find: '@schema', replacement: here('../shared/schema') }] },
      build: { outDir: here('../_site/scan'), emptyOutDir: true, target: 'es2020', modulePreload: { polyfill: false }, assetsInlineLimit: 0, rollupOptions: { output: { entryFileNames: 'index.js' } } },
    };
  return {
    // 相对路径：打包后可直接双击 / 任意子目录托管
    base: './',
    define: { __APP_VERSION__: JSON.stringify(APP_VERSION) },
    plugins: [preact(), ...(eda ? [viteSingleFile()] : [ortRuntime(), lanRelay()])],
    publicDir: eda ? false : 'public',
    resolve: {
      alias: [
        { find: '@schema', replacement: here('../shared/schema') },
        ...(eda
          ? [
              { find: /^\.\/workers$/, replacement: here('./src/lib/workers.inline.ts') },
              { find: /^\.\/(lib\/)?ocr$/, replacement: here('./src/lib/ocr.stub.ts') },
            ]
          : []),
      ],
    },
    build: eda
      ? {
          outDir: here('../plugins/jlceda/iframe'),
          emptyOutDir: false, // 目录里还有自检页
          assetsInlineLimit: Number.MAX_SAFE_INTEGER, // wasm 以 base64 内联
        }
      : {},
    server: {
      port: 5180,
      strictPort: true,
      host: true, // 手机扫码上传要能从局域网访问
      fs: { allow: ['..'] },
    },
    worker: {
      format: 'es',
      ...(eda ? { rollupOptions: { output: { inlineDynamicImports: true } } } : { plugins: () => [dropBundledOrt()] }),
    },
    test: { environment: 'node' },
  } as any;
});
