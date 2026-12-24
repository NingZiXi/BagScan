# desktop — BagScan 料带寻位 桌面版（Windows exe）

把 BagScan 核心打成一个独立的 Windows 桌面程序（Electron，自带浏览器内核）：双击弹出自带窗口，不用装 Node、不用开浏览器，也不用 BagScan 助手。

## 功能

和网页版一样：导入板子（KiCad / Altium CSV / board.json）、Gerber 板图、料单生成二维码标签、扫码焊接、照片找料、备份恢复；数据存在本机（`%APPDATA%\BagScan`，和浏览器 / 嘉立创面板里的数据分开，需要的话在网页版“备份”再到桌面版“恢复”）。

- **手机连接（HTTPS + 本地证书）**：exe 内置两个服务，共用同一份中转状态：
  - HTTP `http://localhost:5190`：电脑窗口加载这个地址（`http://localhost` 是安全环境，窗口里可用电脑摄像头实时扫码）；
  - HTTPS `https://电脑IP:5191`：给手机用。第一次运行会生成一个本地 CA（`%APPDATA%\BagScan\https\`）并用它签本机服务器证书（SAN 带所有局域网 IP 和 localhost，换 IP 自动用同一 CA 重签）。
  - 手机第一次连：在“连接手机”弹窗里扫“先装本地证书”的小码（`http://电脑IP:5190/ca.crt`）下载并信任 CA（Android：设置 → 安全 → 加密与凭据 → 安装证书 → CA 证书；iPhone：设置 → 已下载描述文件安装，再到“关于本机 → 证书信任设置”打开），之后扫配对码（`https://电脑IP:5191/?m=…`）没有“不安全”提示，手机端直接开摄像头实时扫码。
  - 端口默认 5190 / 5191，被占用会往后找；第一次运行 Windows 防火墙询问时点“允许”（专用网络）。
- **30 天试用 / 授权**（离线、非对称签名，授权可选期限）：
  - 首次运行起 30 天（一个月）试用，正常使用不提示；到期且没激活时只显示授权页（机器码 + 输入注册码）。
  - 隐藏入口：点顶栏左上角 Logo（回到首页图标）**连续 10 次**，弹出授权窗口显示机器码、可提前输入注册码。平时不显示机器码。
  - 机器码 = 本机 MachineGuid 的 HMAC（`XXXX-XXXX-XXXX`）。
  - 注册码 = 用 **Ed25519 私钥**对 `bagscan-license-v2|<机器码>|<到期时间>` 的签名；文本 = 8 位十六进制到期时间（`00000000` = 永久）+ base32 的 64 字节签名（共 111 位，按 4 位分组显示，粘贴进输入框即可）。到期时间参与签名，改日期验签会失败；过期后软件提示“授权已到期”，需重新激活（不回到试用）。软件里只有**公钥**（`license.cjs` 的 `PUBLIC_KEY_PEM`），解开 exe 也拿不到私钥，无法做通用注册机。
  - 私钥：`tools/license-private.pem`（备份），同时内嵌在 `tools/license-gen.html` 里；**这两个都不要发给用户、不要打进安装包**（`package.json` 的 `files` 只打包 `build-main/` 下的 main/license/certs/preload）。
  - 试用记录写三处（userData、`%LOCALAPPDATA%\BagScan\state.dat`、注册表 `HKCU\Software\BagScan`），取最早开始时间 / 最大最后在线时间，删文件、改系统时间都不能延长试用；存的注册码每次启动都重新验签。
  - **授权码生成器（内部工具）**：用浏览器打开 `tools/license-gen.html`（内嵌 tweetnacl，离线可用），输入用户的机器码，选择**授权时间**（1 个月 / 3 个月 / 6 个月 / 1 年 / 永久 / 自定义到期日期）→ 生成对应期限的注册码。自检：`node scripts/check-license.cjs`。
- **加固**：
  - 打包前用 `scripts/obfuscate.mjs`（javascript-obfuscator：控制流平坦化、死代码、字符串数组 base64 + 拆分）把 `main.cjs / license.cjs / certs.cjs / preload.cjs` 混淆到 `build-main/`，asar 里只有混淆后的代码。
  - Electron fuses：关闭 `RunAsNode`、`NODE_OPTIONS`、`--inspect`、`file://` 额外权限；开启 `EnableCookieEncryption`、`EnableEmbeddedAsarIntegrityValidation`、`OnlyLoadAppFromAsar`（asar 被改会拒绝启动）。
  - 没有代码签名证书（未做），所以首次运行仍有 SmartScreen 提示。
- 发布信息：作者 Lsq；窗口标题 / 程序名 BagScan 料带寻位；当前版本 1.0.7。

## 构建

需要 Node 20+，Windows 上打包用。

```bash
cd desktop
npm install                     # 安装 electron / electron-builder / node-forge
# 国内网络下载 Electron 慢/失败时：
#   ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npm install
npm run dist                    # 构建网页 → electron-builder 打 portable 单文件 exe
```

产物：`desktop/release/BagScan-<版本>.exe`（单文件，约 122 MB；未签名，首次运行 Windows 会提示“已保护你的电脑”，点“更多信息 → 仍要运行”）。
另有 `release/win-unpacked/BagScan.exe`（免解压目录版）。

只准备文件 / 本地调试：

```bash
npm run start:built             # 构建网页 + 复制 lan 中转脚本到 stage/ 后启动 electron .
npm start                       # 已准备好 stage/ 时直接启动
```

## 结构

| 文件 | 作用 |
|---|---|
| `main.cjs` | Electron 主进程：HTTP + HTTPS 服务（共用中转）、窗口、摄像头权限、外链用系统浏览器打开、单实例、授权 IPC |
| `preload.cjs` | 把授权接口（`window.bagScan.license`）交给页面，页面拿不到 Node |
| `license.cjs` | 试用期（30 天）、机器码、Ed25519 公钥验签（含授权到期时间）、三处防删防回拨存储 |
| `certs.cjs` | 生成/缓存本地 CA 和服务器证书（node-forge 签发，Node 原生生成 RSA 密钥） |
| `scripts/obfuscate.mjs` | 打包前混淆主进程脚本到 `build-main/`（源码不进 asar） |
| `scripts/check-license.cjs` | 自检：生成器签名 = 公钥验签、试用/激活/回拨逻辑 |
| `tools/license-gen.html` | 作者用的离线授权码生成器（内嵌 Ed25519 私钥，输入机器码+授权时间 → 111 位注册码），**不要随软件发布** |
| `tools/license-private.pem` | Ed25519 私钥备份（不打包），**不要泄露** |
| `scripts/prepare.mjs` | 准备 `stage/`：构建 `../app` → `stage/web`；复制 `../app/lan/{server,relay}.mjs` → `stage/lan`；图标用 `../helper/bagscan.ico` |
| `package.json` | Electron 依赖和 electron-builder 配置（portable 目标，输出 `release/`） |

桌面版的内置服务就是 `app/lan/` 的 Node 实现（不是 `helper/` 的 Go 助手），所以没有 KiCad 桥接（KiCad 插件连的是 5190 上的助手）。
