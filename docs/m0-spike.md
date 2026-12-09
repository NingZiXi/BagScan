# M0 技术验证结论（2026-12-07）

脚本在 `spikes/m0/`（`qrtile.py`、`kspike*.py`）。解码结果 `qr_found.json` 含订单号，放在 `_local/m0-data/`，不进仓库。

## 1. 立创标签二维码 ✅ 可用，是整个项目的关键

二维码内容（纯文本，类 JSON）：

```
{on:SO26112528033,pc:C55513,pm:PCM1808PWR,qty:2,mc:,cc:1,pdi:252136446,hp:21}
```

| 字段 | 含义 |
|---|---|
| on | 订单号 |
| pc | 立创 C 编号 |
| pm | 厂家型号（MPN） |
| qty | 数量 |
| pdi | 立创内部明细 ID（每袋唯一） |
| mc / cc / hp | 未确定，不依赖 |

- 解码库：`zxing-cpp`（pip 安装即可，浏览器端有 WASM 版 `zxing-wasm`）。
- **分区近拍（4 张 12MP）**：整图解码加 2×/3× 分块放大，识别出 64/84 袋。漏掉的多是反光、褶皱、斜拍的标签。
- **整桌一张照（12MP，约 70 袋）**：0 个。每个码只有约 70px，约 2px/模块，加上手机降噪抹掉了模块边界。经验下限是每个码 ≥ 约 150px（约 4px/模块）。
- **二维码比人工识读准**：它纠正了我手工识读时抄错的 5 个 C 编号（C14789→C14709、C1663→C1644、C25876→C25076、C3014812→C3014012、C431548→C431540），已同步修正到 `data.js`。

**设计结论**：
- 拍照引导改为“分区近拍”，或者手机实时扫码：逐袋扫，同时记录袋子在桌面照片上的位置。
- 解不出的码退回人工框选并确认。
- 二维码里**没有规格和封装**（阻容只有 MPN，例如 CL10A106KP8NNNC），所以阻容的“值+封装”需要通过 C 编号查库。可选方案是离线缓存 jlcparts 数据集，这一点未验证。

## 2. 嘉立创EDA 扩展 API ✅ 能力足够（已实测）

已在 JLCEDA Pro 客户端（bridge 4.1.126）中用 `doc api` 核实以下接口：

| 需求 | 接口 | 状态 |
|---|---|---|
| 读全部器件 | `pcb_PrimitiveComponent.getAll(layer?)` | beta |
| 位号、C 编号 | `getState_Designator()`、`getState_SupplierId()` | ✅ |
| 封装焊盘 | `getAllPinsByPrimitiveId` | beta |
| 选中器件 | `pcb_SelectControl.doSelectPrimitives(ids)`、`clearSelected` | beta |
| 读取用户选中 | `getAllSelectedPrimitives`，以及 `pcb_Event.addMouseEventListener` / `addPrimitiveEventListener` | beta |
| 画布高亮标记 | `dmt_EditorControl.generateIndicatorMarkers(shapes, color, lineWidth, zoom)`，支持点、圆、矩形，单位 mil，可自动缩放定位 | beta |
| 缩放到选中 | `dmt_EditorControl.zoomToSelectedPrimitives` | ✅ |
| 嵌入面板 | `sys_IFrame.openIFrame('/iframe/index.html', w, h, id)`，HTML 打包在扩展里，仅扩展可调用 | beta |
| 3D 视图 | `openPcb3DPreview`、`pcb_3DPreview.setCamera` | ✅ |

- **内置焊接辅助工具：API 里搜不到任何接口**（search 关键词 solder / 焊接）。“联动”只能做成我们自己的面板，用选中加指示标记实现同等效果，无法驱动它的界面。
### 实测补充（登录后，在无界面会话里完成）

测试工程是临时建在 `D:\PCB\PCB_progect` 下的 `m0-spike-tmp`，测完已删除。

| 测试 | 结果 |
|---|---|
| 按 C 编号从系统库放器件 | ✅ `lib_Device.searchByProperties({supplierId})` 加 `create`，C55513、C1525、C25905 都放置成功 |
| `getAll` 读器件 | ✅ 3ms。可读位号、`getState_SupplierId()`（直接就是 C 编号）、层、x/y（mil）、角度、封装名（例如 `TSSOP-14_...`、`C0402`） |
| 器件属性 | ✅ 系统库器件自带 `Value`、`Tolerance`、`Voltage Rating` 等。**嘉立创的板子做匹配比 KiCad 更容易** |
| 焊盘 | ✅ `getAllPinsByPrimitiveId`，PCM1808 读到 14 个焊盘，每个都有坐标和编号 |
| 选中 | ✅ `doSelectPrimitives`，`getAllSelectedPrimitives_PrimitiveId` 回读一致，渲染图上能看到选中高亮 |
| 缩放到选中 | ✅ `zoomToSelectedPrimitives` 返回视口范围 |
| 指示标记 | ✅ 圆形、矩形都渲染出来了。注意两点：① 渲染是异步的，要等约 1 秒才看得到；② 截图里颜色显示成灰色，传入的颜色参数似乎没生效，需要在有界面的窗口里再确认 |
| 删除工程 | ❌ `deleteProject` 返回 false，最后手动删的文件夹。插件不会用到这个接口，影响不大 |

**结论**：嘉立创扩展需要的能力全部实测可用。剩下没测的只有 `sys_IFrame`（只能在打包好的扩展里调用），放到 M3 写扩展时验证。

## 3. KiCad 10 IPC API ✅ 实测通过

环境：KiCad 10.0.7，IPC 服务已开启；在临时 venv 里装 `kicad-python` 0.9.3，打开 SoundJoy 板子的**副本**进行测试。

| 需求 | 结果 |
|---|---|
| 连接、读版本 | ✅ `10.0.7` |
| 读全部封装 | ✅ 40 个，用时 0.01s。可读位号、值、层、坐标（nm）、角度 |
| 读自定义字段 | ✅ 可读 `texts_and_fields`，本板有 Manufacturer、MPN，**没有 LCSC 字段** |
| 封装外形 | ✅ `definition.pads`（U5 有 14 个）、`definition.shapes`，以及 `get_item_bounding_box` |
| 在编辑器中选中 | ✅ `add_to_selection([C4,C6,C9])` 之后，`get_selection` 回读一致 |
| 读取用户选中 | ✅ `get_selection()`，没有事件回调，需要轮询 |
| 缩放到器件 | ❌ 没有对应接口（只有 `interactive_move`），用户需要手动按缩放快捷键 |

**交叉匹配**（板子 MPN 对比二维码 pm）：
- U5 PCM1808PWR → C55513、U4 USBLC6-2SC6 → C7519，命中。
- U2、U3 没匹配上，因为它们的二维码没识别出来。
- FB1 板上写的是 BLM18PG601，实物是替代料 121。
- 31 个阻容没有 MPN，必须走“值+封装”匹配。这也说明前面那条“C 编号查规格”的需求成立。

## 对计划的影响

1. M1 核心数据模型以 **C 编号和 MPN 双键** 为准，阻容走“C 编号查库得到值和封装”再匹配。
2. 拍照流程改为分区近拍或手机扫码，不做整桌一张照片的自动识别。
3. KiCad 插件可以照原计划做；“缩放定位”改成在我们自己的焊接视图里做。
4. 嘉立创扩展可行，但只能做“自己的面板 + 选中 + 指示标记”，不能驱动内置焊接辅助。实测已通过，而且嘉立创器件自带 C 编号和规格，接入成本比 KiCad 低。
