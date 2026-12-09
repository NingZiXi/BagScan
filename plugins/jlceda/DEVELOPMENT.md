# plugins/jlceda 开发说明（M3）

> 面向用户的介绍（也是扩展商店的详情页）在 [README.md](README.md)，更新记录在 [CHANGELOG.md](CHANGELOG.md)。本文件不打进扩展包（见 `.edaignore`）。

扩展名 `bagscan`，显示名“BagScan 料袋助手”。用官方脚手架 [easyeda-api-sdk](https://github.com/easyeda/easyeda-api-sdk) 搭建（TypeScript + esbuild）。
官方文档：<https://prodocs.lceda.cn/cn/api/guide/how-to-start.html>

## 构建

需要 Node ≥ 20.17。

```
npm install
npm run build:all   # = 构建面板（app/ 单文件版）+ 打包扩展
```

产物：`build/dist/bagscan_v<版本>.eext`。在嘉立创EDA 专业版里 **高级 → 扩展管理器 → 导入** 安装。改完代码先在 `extension.json` 里升版本号，再重新构建、导入。

- `npm run build:panel`：只构建面板，即在 `app/` 里执行 `pnpm build:eda`，输出 `iframe/index.html`。
- `npm run build`：只打包扩展（`src/index.ts` → `dist/index.js`，连同 `iframe/` 等打成 `.eext`）。
- **免手动导入**：客户端开着时运行 `npm run deploy:all`（构建 + 装进客户端），或只装现成的包 `npm run deploy`。加 `-- --reload` 装完自动刷新编辑器窗口（未保存的修改会丢），不加就重启客户端生效。
  - 原理见 `build/install.mjs`：借客户端命令行 `lceda-pro invoke` 在编辑器里执行代码，按导入时的同样格式改写 IndexedDB `User_*_v*` 里的 `extensionsIndex` / `extensionsObjectStorage`，保留原有开关。非官方接口，客户端升级后可能失效，脚本发现格式不对会停下。
  - 已验证（客户端 4.1.126）：0.4.0 → 0.5.0，刷新后 `getExtensionFile` 读到新文件，扩展正常加载。
  - 客户端路径默认 `D:\lceda-pro\lceda-pro.exe`，别处用环境变量 `LCEDA_EXE` 指定。
- 调试：编辑器 URL 加 `?cll=debug`，连按三次 F12 打开开发者工具；客户端在控制台执行 `window.location.href = 'https://client/editor?cll=debug'`。

## 结构

| 文件 | 作用 |
|---|---|
| `extension.json` | 扩展信息；PCB 顶部菜单 “BagScan” → “打开料袋助手” |
| `src/index.ts` | 入口，只负责打开面板（`sys_IFrame.openIFrame`） |
| `iframe/index.html` | 面板 = 核心网页应用的单文件构建（生成文件，不进仓库） |

## 面板的关键约束（已核实）

- **资源不递归加载**：面板 HTML 在安装时存进 IndexedDB，只加载 HTML 本身及其直接引用的文件。所以面板用单文件构建：JS、CSS、识别 Worker、zxing wasm 全部内联进一个 `index.html`（约 1.4 MB，gzip 后 550 KB）。官方的 iBOM 扩展也是这样做的。已在浏览器里用 Blob URL 加载验证，识别正常。
- **面板里直接用 `eda` 对象**：官方 SKILL 文档写明 iframe 内脚本可以直接访问全局 `eda`（不要用 `window.parent.eda`），所以面板可以自己读板子、选中器件、画标记，不需要消息总线中转。
- **坐标**：嘉立创内部 Y 轴向上，我们的格式 Y 向下，读取时要取反；焊盘用 `component.getAllPins()`。
- `openIFrameToPanel`（停靠到左/右/底部面板）要 EDA v4.2+，客户端 4.1.126 上没有，先用弹窗 `openIFrame`（可最大化/最小化），以后按版本检测再用停靠。

## 能力（M0 已实测，见 docs/m0-spike.md）

- **读器件**：`pcb_PrimitiveComponent.getAll()`，读取 `getState_SupplierId()`（C 编号）、位号、坐标和属性（Value 等）。
- **定位**：选中 `pcb_SelectControl.doSelectPrimitives`，标记 `dmt_EditorControl.generateIndicatorMarkers`，缩放 `zoomToSelectedPrimitives`。
- 嘉立创内置的“焊接辅助”没有开放接口，所以用自己的面板替代。

## 客户端实测结果（2026-12-07，JLCEDA Pro 客户端 4.1.126，Chrome 146 内核；当时的自检页已移出插件，存档在 _local/archive/selftest.html）

| 项目 | 结果 |
|---|---|
| 面板地址 | `blob:https://pro.lceda.cn/…`，origin 是 `https://pro.lceda.cn` |
| `eda` 全局对象 | ✓ 面板里可以直接用 |
| 读 PCB 器件 | ✓ 233 个器件，C 编号直接可读 |
| 选中器件 | ✓ `doSelectPrimitives` 返回 true |
| sys_Storage / IndexedDB / localStorage | ✓ 都能读写 |
| Blob 模块 Worker、WebAssembly、fetch data: URL | ✓ 都可用，识别 Worker 和内联 wasm 的前提成立 |
| `openIFrameToPanel` | ✗ 不存在（需 v4.2+） |
| Worker 内解码图片 | ✓ 图片 Blob → createImageBitmap → OffscreenCanvas → 读像素，正确（0.1.1 复测）。0.1.0 的失败是测法有误：对空白 OffscreenCanvas 调用，普通 Chrome 也会失败 |

结论：
- 面板方案可行，面板里能直接读板子、选中器件，不需要消息总线。
- **存储和独立网页隔离**：面板的 origin 是 pro.lceda.cn，看不到 localhost 或其他网址上的独立网页数据。料袋库要在面板里重新扫照片，或从独立网页导出 `inventory.json` 再导入面板。

## 已接入（0.2.0）

读取和转换代码在 `app/src/lib/jlceda.ts`：采集（`readEdaBoard`）和转换（`jlcedaToBoard`，有单元测试）分开。

- **读当前 PCB**：板子匹配页的“读取当前 PCB”。器件（位号、C 编号、MPN、封装名、层、坐标、角度）、焊盘（`getAllPinsByPrimitiveId`）、外接框（`pcb_Primitive.getPrimitivesBBox`）、板框（BOARD_OUTLINE 层折线，含圆弧）。
  - mil → mm，Y 轴翻转，原点取板框左上角。
  - 值 = `Value` 属性 + 耐压 + 精度（如 `100nF / 50V ±10%`），供匹配解析规格；没有 `Value` 时用名称（`={…}` 引用除外）。
  - 不进 BOM（`getState_AddIntoBom() === false`）的算 DNP。
  - 器件的 primitiveId 存进 `Component.uid`，用于回到画布选中。
  - 在 233 个器件的实际工程上用 CLI 跑过：0.5 秒读完，全部器件都有外接框和焊盘，都落在板框内。
- **画布联动**：
  - 板子匹配页每组有“画布选中”（选中并缩放）。
  - 取料页换袋、焊接页换组时，自动在画布上选中这些位号（不缩放）。
  - 焊接页点板子视图上的器件、或点“画布定位”，选中并缩放过去。

## 0.5.0

- 取料、焊接合并成“取料焊接”一页：照片（料袋在哪）和板子（焊到哪）并排对照，左上切换取料/焊接模式，可只看照片或只看板子。
- 选中料袋时先看全图（其余变暗、选中框闪几圈），在照片上点框才放大。顺带修了照片上的料袋框用鼠标点不中的问题（按下就捕获指针，click 落到了容器上）。
- 连接手机：面板会连本机的 BagScan 局域网助手（`app` 目录 `pnpm lan`，端口 5190）。面板 origin 是 https://pro.lceda.cn，访问 http://localhost 依赖 Chrome 对 localhost 的放行和 Private Network Access 预检（中转已返回 `Access-Control-Allow-Private-Network`），待客户端实测。
- 新图标、商店横幅（`images/src/` 是源文件，`bash images/src/render.sh` 重新生成），README 改成面向用户的介绍。

## 0.4.0

- 识别率：整图扫完后对“定位到但解码失败”的二维码逐个定点补救（放大 × 对比度/USM 锐化 × 两种二值化）；仍读不出的在照片上画橙色虚线框，点框补录。测试照片 65 → 70 袋，其余 13 袋全部标出位置。每张照片耗时约 18 → 26 秒。
- 二维码在照片里小于 140 像素时提示靠近拍。

## 0.3.0

- 照片转正、旋转、拼接（和独立网页同一套代码）：添加照片时按二维码方向自动转正；照片栏有 ↺ ↻ 转正 和“拼接…”。

## 0.2.1

- 整图扫描在三遍 Lanczos 之后补一遍 1024 块×2 的 canvas 放大，测试照片一次扫描 64 → 65 袋（找回 C11702）。
- 分块识别出错不再静默吞掉：扫描结果里显示“N/M 块识别出错（错误信息）”，用来判断客户端环境是否拖累识别。
- 已确认面板的单文件构建本身没有降低识别：把面板里内联的 Worker 拿到普通浏览器里跑同样 4 张照片，结果和独立网页一致。

## 待办

1. 在客户端里实测 0.5.0：
   - 0.4.0 的识别和拼接在客户端里已跑通（用户截图：全景上读出的料袋和橙色未读框与独立网页一致）。
   - 面板能否连上 http://localhost:5190 的局域网助手（“连接手机”是否显示二维码）；手机传来的照片和补拍能否进面板。
   - 取料焊接页在面板窗口尺寸下的布局；读取当前 PCB、画布选中。
2. 面板里的标签文字识别：独立网页已接入（二维码读不出时读 C 编号），面板单文件构建暂不带（模型 + 运行时约 30 MB）。等 0.4.0 实测后再定：面板按需从网络下载模型，或扩展包里带模型文件。
3. 面板和独立网页数据不共用：加“导入料袋库”（含照片），或在面板里直接扫照片。
4. 开源仓库建好后：README 里“局域网助手随 BagScan 开源项目提供”加上仓库链接，extension.json 填 homepage / bugs / repository。
5. 指示标记 `generateIndicatorMarkers`（M0 发现颜色参数可能不生效），视需要再加。
