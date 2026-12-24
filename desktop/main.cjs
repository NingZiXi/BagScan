// BagScan 料带寻位 桌面版（Electron）：一个窗口 + 内置 HTTP/HTTPS 服务 + 离线授权。
// 网页、OCR 模型和局域网中转都打在 exe 里（stage/ 由 scripts/prepare.mjs 准备），不用装 Node、不用开浏览器。
//
// 服务（app/lan 的 Node 实现，和 pnpm lan / BagScan 助手同一套接口）：
//   - HTTP  （默认 5190，被占往后找）：电脑窗口加载 http://localhost:<端口>/，数据存在本机 userData；
//   - HTTPS （默认 5191，带本地 CA 签的服务器证书）：给手机用。手机先装一次本地 CA（/ca.crt），
//     再扫“连接手机”的二维码打开 https://电脑IP:5191/?m=口令，手机端就能开摄像头实时扫码、不再提示不安全；
//   - 两个服务共用同一个中转（同一个口令和状态），手机和电脑的数据同步不受影响。
const { app, BrowserWindow, Menu, dialog, session, shell, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const net = require('node:net');
const http = require('node:http');
const https = require('node:https');
const { pathToFileURL } = require('node:url');
const { createLicense } = require('./license.cjs');
const { ensureCerts } = require('./certs.cjs');

const APP_TITLE = 'BagScan 料带寻位';
const stage = app.isPackaged ? path.join(process.resourcesPath, 'stage') : path.join(__dirname, 'stage');
const webRoot = path.join(stage, 'web');

// 数据存储位置：设置本身存在固定的引导位置（%APPDATA%\BagScan\settings.json）；
// 选过别的目录时，必须在 app ready 之前把 userData 指过去（IndexedDB、本地存储、证书、授权记录都跟着走）。
const BOOT_DIR = path.join(app.getPath('appData'), 'BagScan');
const BOOT_FILE = path.join(BOOT_DIR, 'settings.json');
function readBoot() {
  try {
    const o = JSON.parse(fs.readFileSync(BOOT_FILE, 'utf8'));
    return o && typeof o === 'object' ? o : {};
  } catch {
    return {};
  }
}
function writeBoot(o) {
  try {
    fs.mkdirSync(BOOT_DIR, { recursive: true });
    fs.writeFileSync(BOOT_FILE, JSON.stringify(o, null, 2));
  } catch (e) {
    console.error('[bagscan] 保存设置失败', e);
  }
}
const DEFAULT_DATA_DIR = BOOT_DIR;
const boot = readBoot();
if (typeof boot.storageDir === 'string' && boot.storageDir.trim()) {
  try {
    fs.mkdirSync(boot.storageDir, { recursive: true });
    app.setPath('userData', boot.storageDir);
  } catch {
    /* 目录不可用时退回默认位置 */
  }
}

/** 导出文件（xlsx、备份 zip 等）存到数据目录下的“导出”文件夹；重名时加 (1)(2)… */
function exportDir() {
  return path.join(app.getPath('userData'), '导出');
}
function uniqueFile(dir, name) {
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length);
  let file = path.join(dir, name);
  for (let n = 1; fs.existsSync(file); n++) file = path.join(dir, `${base} (${n})${ext}`);
  return file;
}

/** 启动出错时把错误写到 userData/error.log，方便排查（弹窗在无控制台的 exe 里看不到详情） */
function logErr(where, e) {
  try {
    const dir = app.getPath('userData');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'error.log'), `[${new Date().toISOString()}] ${where}: ${(e && e.stack) || e}\n`);
  } catch {
    /* 写不了日志就算了 */
  }
}
process.on('uncaughtException', (e) => logErr('uncaughtException', e));
process.on('unhandledRejection', (e) => logErr('unhandledRejection', e));

/** @type {import('node:http').Server[]} */
let servers = [];
/** @type {BrowserWindow | null} */
let win = null;
let license = null;

/** 找可用端口：从 start 开始往后试 tries 个；跳过 skip 里的端口 */
function findPort(start, tries, skip = new Set()) {
  return new Promise((resolve) => {
    const attempt = (port, left) => {
      if (skip.has(port)) {
        if (left > 0) attempt(port + 1, left - 1);
        else resolve(0);
        return;
      }
      const s = net.createServer();
      s.once('error', () => {
        if (left > 0) attempt(port + 1, left - 1);
        else resolve(0); // 交给系统随便给一个
      });
      // 和真正监听一样绑 0.0.0.0（只绑 :: 的话，别的程序占着 IPv4 的端口也会误判成空闲）
      s.listen(port, '0.0.0.0', () => {
        const p = s.address().port;
        s.close(() => resolve(p));
      });
    };
    attempt(start, tries);
  });
}

function listen(srv, port) {
  return new Promise((resolve, reject) => {
    srv.once('error', reject);
    srv.listen(port, '0.0.0.0', () => resolve(srv.address().port));
  });
}

async function startServers() {
  const { createLanRelay } = await import(pathToFileURL(path.join(stage, 'lan', 'relay.mjs')).href);
  const { createLanHandler } = await import(pathToFileURL(path.join(stage, 'lan', 'server.mjs')).href);
  const httpPort = await findPort(5190, 20);
  const httpsPort = await findPort(httpPort + 1, 20, new Set([httpPort]));

  // 本地 CA + 服务器证书（第一次运行会生成，约一秒；以后直接用）
  let certs = null;
  try {
    certs = ensureCerts(path.join(app.getPath('userData'), 'https'));
  } catch (e) {
    console.error('[bagscan] 生成 HTTPS 证书失败，手机只能用 HTTP：', e);
  }
  let httpsReady = false;
  const relay = createLanRelay({ port: () => httpPort, httpsPort: () => (httpsReady ? httpsPort : null) });

  const readFile = (p) => {
    const file = path.normalize(path.join(webRoot, p));
    if (!file.startsWith(webRoot + path.sep)) return null;
    try {
      return fs.statSync(file).isFile() ? fs.readFileSync(file) : null;
    } catch {
      return null;
    }
  };
  const extra = (req, res) => {
    try {
      const pathname = new URL(req.url ?? '/', 'http://x').pathname;
      if (certs && pathname === '/ca.crt') {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/x-x509-ca-cert');
        res.setHeader('Content-Disposition', 'inline; filename="BagScan-CA.crt"');
        res.end(certs.caDer);
        return true;
      }
    } catch {
      /* 解析 URL 失败就按普通请求处理 */
    }
    return false;
  };

  const handler = createLanHandler({ relay, readFile, extra });
  const httpSrv = http.createServer(handler);
  const port = await listen(httpSrv, httpPort);
  servers.push(httpSrv);

  if (certs) {
    try {
      const httpsSrv = https.createServer({ key: certs.key, cert: certs.cert }, handler);
      await listen(httpsSrv, httpsPort);
      servers.push(httpsSrv);
      httpsReady = true;
    } catch (e) {
      httpsReady = false;
      console.error('[bagscan] HTTPS 服务启动失败，手机只能用 HTTP：', e);
    }
  }
  return { httpPort: port, httpsPort: httpsReady ? httpsPort : null };
}

/** 摄像头、剪贴板等权限：本应用是本地页面，直接允许（实时扫码要用摄像头） */
function setupPermissions() {
  const ses = session.defaultSession;
  const ok = (permission) => permission === 'media' || permission === 'clipboard-sanitized-write' || permission === 'clipboard-read';
  ses.setPermissionRequestHandler((_wc, permission, cb) => cb(ok(permission)));
  ses.setPermissionCheckHandler((_wc, permission) => ok(permission));
}

async function createWindow(port) {
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 1024,
    minHeight: 640,
    title: APP_TITLE,
    icon: path.join(stage, 'icon.ico'),
    frame: false, // 无边框：顶栏兼当标题栏（拖动窗口、右上角自绘最小化/最大化/关闭）
    autoHideMenuBar: true,
    backgroundColor: '#f5f6f8',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.once('ready-to-show', () => win && win.show());
  win.on('closed', () => (win = null));

  const origin = `http://localhost:${port}`;
  // 外部链接（官网、GitHub 等）用系统浏览器打开，不在窗口里跳走
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) && !url.startsWith(origin)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith(origin)) return;
    e.preventDefault();
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
  });
  await win.loadURL(`${origin}/`);
}

// 无边框窗口的按钮（页面顶栏右上角）
ipcMain.on('win:minimize', () => {
  if (win) win.minimize();
});
ipcMain.on('win:toggle-max', () => {
  if (!win) return;
  if (win.isMaximized()) win.unmaximize();
  else win.maximize();
});
ipcMain.on('win:close', () => {
  if (win) win.close();
});
ipcMain.on('app:version', (e) => {
  e.returnValue = app.getVersion();
});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  app.whenReady().then(async () => {
    app.setAppUserModelId('com.lsq.bagscan');
    setupPermissions();

    // 试用 / 授权：180 天试用期，到期没激活就只显示授权页（数据在三处：userData、%LOCALAPPDATA%、注册表）
    license = createLicense({
      userData: app.getPath('userData'),
      localData: path.join(process.env.LOCALAPPDATA || app.getPath('appData'), 'BagScan'),
    });
    ipcMain.handle('license:info', () => license.info());
    ipcMain.handle('license:activate', (_e, code) => license.activate(String(code ?? '')));

    // 导出文件统一存到数据目录下的“导出”文件夹（之前用浏览器默认下载位置，通常就是系统“下载”文件夹）
    try {
      fs.mkdirSync(exportDir(), { recursive: true });
    } catch {
      /* 建不了就按默认下载位置 */
    }
    session.defaultSession.on('will-download', (_e, item) => {
      let saved = '';
      try {
        const dir = exportDir();
        fs.mkdirSync(dir, { recursive: true });
        saved = uniqueFile(dir, item.getFilename());
        item.setSavePath(saved);
      } catch {
        /* 用默认位置 */
      }
      // 下载完成告诉页面（弹“已保存到 …”提示）
      item.once('done', (_ev, state) => {
        if (state !== 'completed') return;
        try {
          const file = saved || item.getSavePath();
          if (win && !win.isDestroyed()) win.webContents.send('export:saved', { path: file, name: item.getFilename() });
        } catch {
          /* 页面已经关了 */
        }
      });
    });
    // 数据存储位置设置（桌面版设置弹窗里改）
    ipcMain.handle('storage:info', () => ({ dir: app.getPath('userData'), exportDir: exportDir(), defaultDir: DEFAULT_DATA_DIR }));
    ipcMain.handle('storage:choose', async () => {
      const opts = { title: '选择数据存储位置', defaultPath: app.getPath('userData'), properties: ['openDirectory', 'createDirectory'] };
      const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
      if (r.canceled || !r.filePaths || !r.filePaths[0]) return { ok: false, canceled: true };
      const dir = path.resolve(r.filePaths[0]);
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.accessSync(dir, fs.constants.W_OK);
      } catch (e) {
        return { ok: false, error: e && e.message ? e.message : String(e) };
      }
      const next = readBoot();
      if (path.resolve(dir) === path.resolve(DEFAULT_DATA_DIR)) delete next.storageDir;
      else next.storageDir = dir;
      writeBoot(next);
      return { ok: true, dir };
    });
    ipcMain.handle('storage:reset', () => {
      const next = readBoot();
      delete next.storageDir;
      writeBoot(next);
      return { ok: true, dir: DEFAULT_DATA_DIR };
    });
    ipcMain.handle('storage:open', async (_e, which) => {
      const dir = which === 'export' ? exportDir() : app.getPath('userData');
      try {
        fs.mkdirSync(dir, { recursive: true });
        return await shell.openPath(dir);
      } catch (e) {
        return e && e.message ? e.message : String(e);
      }
    });
    ipcMain.on('app:relaunch', () => {
      app.relaunch();
      app.exit(0);
    });

    try {
      if (!fs.existsSync(path.join(webRoot, 'index.html'))) throw new Error(`找不到网页文件：${path.join(webRoot, 'index.html')}`);
      const r = await startServers();
      await createWindow(r.httpPort);
    } catch (e) {
      logErr('startup', e);
      dialog.showErrorBox(`${APP_TITLE} 启动失败`, e && e.message ? e.message : String(e));
      app.quit();
    }
  });

  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => {
    for (const s of servers) {
      try {
        s.close();
      } catch {
        /* 退出时关服务失败不影响退出 */
      }
    }
  });
}
