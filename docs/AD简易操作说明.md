# Altium Designer 操作说明（配合 BagScan 料带寻位使用）

> 目标：从 AD 导出 **拣料文件（Pick and Place CSV）** 和 **Gerber + 钻孔**，导入 BagScan 后即可在板图上看到全部位号和真实板图。
> 只需操作一次；以后重新导出覆盖同名文件即可。

---

## 一、导出拣料文件（Pick and Place CSV）

1. 在 AD 中打开要焊的 **PCB** 文档。
2. 菜单：**文件 → 装配输出 → Generates pick and place files…**
   （英文菜单：File → Assembly Outputs → Generates pick and place files…）
3. 按下表设置：

   | 选项 | 选择 |
   |---|---|
   | 单位 | **公制（M）** |
   | 格式 | **CSV** |
   | 分隔符 | **逗号** |
   | 显示单位(S) | 可不勾 |
   | Y-翻转底层元件 | **不要勾** |
   | 包含装配变量元器件 | 不勾 |
   | 包括标准（无BOM）条目 | 建议勾上 |
   | 额外列（左侧列表） | 建议勾选 **BOM_Supplier Part**、**BOM_Manufacturer Part**（如果工程里填了 C 编号/型号，匹配更准） |

   右侧表格应能看到这些列：`Designator`、`Comment`、`Layer`、`Footprint`、`Center-X(mm)`、`Center-Y(mm)`、`Rotation`。
4. 点 **确定**。
5. 生成的文件在工程目录的 `Project Outputs for XXX` 文件夹里，文件名类似 `Pick Place for XXX.csv`。

---

## 二、导出 Gerber 文件

1. 菜单：**文件 → 制造输出 → Gerber Files…**
   （File → Fabrication Outputs → Gerber Files…）
2. **General** 页：
   - Units：**Millimeters**
   - Decimal：默认即可（如 0.0001 mm）
   - Outputs：选 **filename.\*（gtl, gbl, gto…）**，**不要选 `*.gbr`**
   - Generate Reports：勾不勾都行（报告文件导入时会自动忽略）
3. **Layers** 页：
   - **Board Outline（板框）** 必须勾上
   - Copper Layers（GTL/GBL）、Silkscreen（GTO/GBO）、Solder Mask（GTS/GBS）、Paste Mask（GTP/GBP）都勾上
   - Mechanical Layers 不用勾
4. 点 **确定**。
5. 文件同样输出到 `Project Outputs for XXX` 文件夹，扩展名如 `.GTL` `.GBL` `.GTO` `.GBO` `.GTS` `.GBS` `.GTP` `.GBP` `.GM` / `.GM1` / `.GKO`（板框）。

---

## 三、导出钻孔文件

1. 菜单：**文件 → 制造输出 → NC Drill Files…**
   （File → Fabrication Outputs → NC Drill Files…）
2. Units 选 **Millimeters**，其余保持默认，点 **确定**。
3. 生成一个 `.TXT` 钻孔文件，和 Gerber 在同一个文件夹里。

> 注意：三样东西保持默认导出即可，**不要修改 PCB 的原点（Edit → Origin）**，CSV 和 Gerber 必须用同一套坐标（默认绝对坐标、毫米）。导出后会生成 `.REP`、`.DRR` 等报告文件，不用管。

---

## 四、在 BagScan 里导入

1. 打开 BagScan 桌面版（首次运行如遇 Windows 提示“已保护你的电脑”，点“更多信息 → 仍要运行”）。
2. 首页第 1 步：点 **导入板子文件** → 选择刚才生成的 **`Pick Place for XXX.csv`**。
   - 成功后卡片会显示板名和位号数量（如 “190 个位号”）。
3. 点 **导入 Gerber 板图**（或“更新板图”）→ 进入 `Project Outputs for XXX` 文件夹：
   - 直接 **Ctrl+A 全选** 里面的文件（或只选 Gerber 文件和 `.TXT` 钻孔）→ 点“打开”；
   - 也可以把整个文件夹压缩成 zip，选这个 zip。
   - `.REP`、`.DRR`、`.APR` 等报告文件会自动跳过，不用删。
4. 成功后板子卡片显示 **真实板图** 和板子尺寸（如 `xx.x × xx.x mm`），进入“扫码焊接”或“照片找料”就能用了。

---

## 五、可选：用料单打印料袋二维码

如果使用的是自己分装的料，袋子没有立创标签：

1. 在 AD 导出物料清单（含 `References`、`Value`、`Footprint`、`Quantity` 列，CSV 格式）。
2. BagScan 顶栏点 **料单标签** → 选择料单文件 → 预览 → **打印标签**。
3. 打印后剪开贴到袋子上，手机扫这个二维码即可关联板子上的位号。

---

## 六、手机连接（可选）

1. 电脑和手机连同一个 Wi-Fi。
2. 软件里点 **连接手机**。
3. 第一次使用：先扫弹窗里的“先装本地证书”小码下载证书并安装（只需一次）：
   - Android：设置 → 安全 → 加密与凭据 → 安装证书 → CA 证书
   - iPhone：下载后到“设置 → 已下载描述文件”安装，再到“关于本机 → 证书信任设置”打开
4. 再扫配对二维码，手机浏览器打开后即可扫码焊接、照片找料。

---

## 七、常见问题

| 现象 | 处理 |
|---|---|
| 导入 CSV 提示“不是 Altium 的拣料文件” | 确认选的是“Generates pick and place files”导出的 CSV，不是 BOM；CSV 里要有 `Designator` 和 `Center-X / Center-Y`（或 `Mid X / Mid Y`）列 |
| 导入 CSV 提示“拣料文件里没有器件” | 检查导出时是否选了 CSV/公制、分隔符是否为逗号；文件被 Excel 打开另存过可能改变格式，请重新从 AD 导出 |
| 导入 Gerber 提示“没认出板框或铜层” | 确认导出时 Units 选了 Millimeters、Outputs 选 `filename.*（gtl, gbl…）`、Layers 页 Board Outline 已勾选，并且选中的是 Gerber 文件而不是只有 `.REP` |
| 提示“板图外框和拣料文件的坐标对不上” | 确认 CSV 和 Gerber 是同一块板、都用默认毫米/绝对坐标导出，且拣料文件没有勾“Y-翻转底层元件”；改了坐标原点的话重新用默认原点导出 |
| 板图对上了但位号位置偏一点 | 通常是导出间距/原点设置不同，用同样的设置重新导出 CSV 和 Gerber 即可；板框线宽会造成 0.05 mm 左右误差，属正常 |
| Windows 提示未知发布者 | 点“更多信息 → 仍要运行” |

---

## 一句话流程

**AD：拣料 CSV + Gerber + 钻孔 → BagScan：导入板子文件（CSV）→ 导入 Gerber 板图（全选输出文件夹）→ 开始扫码焊接。**
