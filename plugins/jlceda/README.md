# BagScan 料袋助手

**随手拿一袋料，扫一下就知道焊在哪。**

[中文](#中文) | [English](#english)

## 中文

从立创商城买回一堆料袋，焊板子时最费时间的是"这个位号用哪袋、那袋焊到哪"。BagScan 读取嘉立创EDA 里当前打开的 PCB，按料袋标签上的二维码（C 编号、型号、数量）把料袋和位号对上，焊接时在板子图上直接标出这袋要焊的位置。

### 两种用法

![首页：读取嘉立创里打开的 PCB，选一种取料方式](./images/demo-home.jpg)

**扫码焊接**：料已经收进料盒。

- 从料盒随手拿一袋，扫一下标签：用手机、USB 扫码枪，或者直接输入 C 编号。
- 板子图上标出这袋要焊的位号，自动翻到对应的一面，嘉立创画布上同时选中。
- 反过来也行：点板子图上的元器件，直接跳到它用的那袋。

![扫码焊接：扫了一袋 4.7kΩ，板子图标出它焊在 R16、R17，勾掉的 R16 变绿](./images/demo-scan.jpg)

**照片找料**：新到一整单料。

![拍照建库：一张桌面照片读出每一袋的 C 编号](./images/demo-library.jpg)

1. **拍照建库**：把料袋摊在桌上、标签朝上拍照，自动读出每一袋。读不出的标签在照片上用橙色虚线框标出，点框放大重读、手动填写，或用手机近拍补录；框标错了地方（不是标签）就在补录里点"不是标签，删掉这个框"。连标签都没找到的，用"框选补录"圈出来；现在不想填就点"标成未读出"，之后用手机统一补拍。
   - **拼接**：一张桌面分几次拍的，可以拼成一张全景。识别完如果发现几张照片有相同的料袋，照片上方会提示"像是同一张桌面分几次拍的"，点"拼接…"就行（建议先拼再补录没读出的标签，拼完会把全景重扫一遍）；不是同一张桌面就点"不用拼"。也可以随时点照片栏左边的"拼接"。照片按缩略图排开，自动按重叠分好组（也可以自己分组、选"不拼"），每组下面预览拼出来的样子，一次拼完几组。拼完会把全景再扫一遍，补回原照片边缘漏掉的标签。
   - **管理照片**：照片栏左边点"全部"，所有照片一格一格排开，可以多选后一起删除（按住 Shift 连选、Delete 删除），"选中没认出料袋的"一键挑出拍错或重复的照片。旋转、转正、改名、删除当前这一张，用照片左上角的小工具条。
2. **核对匹配**：按 C 编号 → 型号 → 值 + 封装自动对上位号。拿不准的列为"待确认"，一键采用推荐或改配；没有料的标成"缺料"。

   ![核对匹配：值相同但封装或耐压不同的列为待确认，给出推荐料袋](./images/demo-match.jpg)

3. **取料焊接**：照片（料袋在哪）和板子（焊到哪）并排，按料袋在桌上的顺序一袋一袋来，空格键 = 下一袋。

   ![取料焊接：左边照片圈出要拿的袋，右边板子标出焊在哪](./images/demo-pick.jpg)

两种用法共用一份焊接进度。

### 板子图

- 读取 PCB 后自动导出 Gerber 生成真实板图，再导出 3D 器件模型（要十几秒，期间嘉立创会卡一下），器件按真实模型画在板子上。
- 正反面一键切换，底面自动镜像。
- 每块板子各存一份进度：换一块板子不会把旧板的"已焊"带过去，读回旧板时原样恢复。

### 手机

手机和电脑连同一个 Wi-Fi（或电脑连手机热点），点顶栏"连接手机"，扫屏幕上的二维码就连上。手机有两种用法：

- **电脑在旁边**：手机当相机和扫码枪，"扫一袋""拍料袋"、补拍没读出来的标签，结果在电脑屏幕上看。"拍料袋"可以连拍：拍完一张点底部的"再拍一张"接着拍。
- **手机独立**：拿着手机走开也能干活，电脑开着别关。和电脑上一样分两个工具：**扫码焊接**（扫一袋、按位号焊）和**照片找料**（底部三步：拍照建库 / 核对匹配 / 取料焊接），也能让电脑重新读取 PCB。

第一次打开会让你选一种，之后在手机顶部切换；两种用法共用一份料袋库和焊接进度。

手机功能要用到电脑上的 **BagScan 助手**（一个小程序，负责在局域网里转发手机的连接）：

1. 第一次点"连接手机"时，在弹窗里点"下载 BagScan 助手"，会按你的系统给出对应的版本。
2. 安装：
   - **Windows**：双击保存下来的安装程序。Windows 问"是否允许此应用对你的设备进行更改"时点"是"（只用来给助手开防火墙端口，限局域网）。如果弹出蓝色的"Windows 已保护你的电脑"，点"更多信息"→"仍要运行"：安装程序还没有数字签名，所以会有这个提示。
   - **macOS 12 及以上**：解压下载的 `BagScanHelper-macOS.zip`，双击 BagScan Helper，按提示安装（会装到"应用程序"文件夹）。助手没有经过苹果公证，第一次打开如果被拦，到"系统设置 → 隐私与安全性"里点"仍要打开"。第一次连手机时 macOS 问是否允许接受传入的网络连接，点"允许"。不想要了把"应用程序"里的 BagScan Helper 拖到废纸篓。
   - **Linux**：给下载的 `BagScanHelper-Linux` 加上可执行权限（右键 → 属性里勾选"允许作为程序执行"，或 `chmod +x`），运行它，按提示安装（装到 `~/.local/share/bagscan`）。开着防火墙（比如 ufw）的话，要放行 5190 端口（TCP）。卸载：运行 `~/.local/share/bagscan/BagScanHelper --uninstall`。
3. 只需要装一次。以后打开插件时助手会自动在后台启动，关掉嘉立创后自动退出。插件更新后如果需要新版助手，顶部会出现提示条，照提示下载重装即可（自动替换旧版）。

macOS、Linux 版助手是 1.0.7 新加的，还没在很多机器上用过，遇到问题请[提 issue](https://github.com/NingZiXi/BagScan/issues)，写上系统版本。不想装助手也行：手机拍的照片用微信、QQ、隔空投送传到电脑后"添加照片"，扫码焊接用 USB 扫码枪或输入 C 编号。

二维码里带着助手每次启动时生成的口令，同一个网络里没扫到这个二维码的人连不进来。

### 安装插件

1. 下载扩展包 `bagscan_v<版本>.eext`：在[嘉立创扩展广场的 BagScan 页面](https://jlc-ext.com/item/nzxhj/bagscan)点“下载”，或者到 [GitHub Releases](https://github.com/NingZiXi/BagScan/releases/latest) 下载。
2. 嘉立创EDA 专业版：**高级 → 扩展 → 扩展管理器 → 导入**，选择下载的文件。
3. 打开 PCB，顶部菜单 **BagScan → 打开料袋助手**。

已在嘉立创EDA 专业版 4.1 上测试；更早的版本没有测过。

### 拍照建议

- 每个二维码在照片里至少约 **150 像素**（手机离桌面 30～40 厘米）。太远会读不出。
- 光线均匀，避开反光；对焦清楚再拍。
- 料袋多就分区拍，一张 10～20 袋；相邻两张留些重叠，之后可以拼成一张全景。

### 数据和备份

- 识别全部在本机完成，照片、料袋和板子只存在这台电脑上，不上传任何服务器。
- "照片找料 → 拍照建库"里的 **备份** 把照片原图、料袋、板子、板图和所有板子的焊接进度打成一个 zip。换电脑、重装插件前先备份，之后用 **恢复** 导回来（会替换当前数据）。
- 嘉立创面板和浏览器网页的本地存储是分开的，两边的数据不互通；要搬过去就用备份 / 恢复。

### 常见问题

- **读出来的袋数比实际少？** 多半是二维码在照片里太小。靠近些分区拍，或者对橙色框里的标签用手机近拍补录。
- **"待确认"是什么？** 型号或封装不完全一致的匹配（例如值相同但封装不同、耐压不够的替代料），确认后才进取料单。
- **手机扫码后页面打不开？**
  - 先确认手机和电脑在同一个 Wi-Fi，并且没开"访客网络 / AP 隔离"。
  - 再双击一次助手安装程序，Windows 询问时点"是"，它会重新放行防火墙。
  - 连接手机的弹窗等一会儿会按自检结果给出具体原因。
- **拼板上有重复的位号？** 第二个起会显示成 `U1·2`、`U1·3`（按器件在嘉立创里的 id 排，每次读取都一样），各自记焊接进度，仍然归到同一袋料。
- **板子没起名字？** 按位号区分是不是同一块板：位号八成以上相同算同一块，进度不会串到别的板上。

### 许可证

Apache-2.0。作者：宁子希。

---

## English

**Grab a bag, scan it, and see where it goes on the board.**

BagScan reads the PCB open in EasyEDA Pro (JLCEDA Pro), matches LCSC component bags to designators using the QR code on each bag label (LCSC part number, MPN, quantity), and highlights where each bag's parts go while you solder. The interface is in Chinese.

**Two ways to work**

- **Scan & solder**: parts already sorted into bins. Scan a bag with your phone, a USB barcode scanner, or type the C number. The board view highlights its designators, flips to the right side, and selects them on the EDA canvas. Click a part on the board view to jump to its bag.
- **Find by photo**: a fresh order. Photograph the bags on your desk and every label is read automatically; unreadable labels are marked on the photo so nothing is lost, and you can mark missed ones yourself for a later phone close-up. Several shots of one desk can be stitched into a panorama (grouped automatically, previewed per group, re-scanned afterwards to catch labels cut off at photo edges). Bags are matched by LCSC number, MPN, or value + package, with uncertain matches left for you to confirm. Then pick and solder bag by bag with the photo and the board side by side.

![Scan & solder](./images/demo-scan.jpg)

![Find by photo: the photo circles the bag to grab, the board shows where it goes](./images/demo-pick.jpg)

**Board view**: real board image from Gerber plus 3D component models, top/bottom toggle, and soldering progress stored per board.

**Phone**: connect over the local network by scanning a QR code. Use the phone as a camera and scanner next to the PC (with burst shooting for bag photos), or carry it away and do library, matching and soldering entirely on the phone. Requires the BagScan Helper on the PC (Windows only for now; downloadable from the panel). On first run Windows SmartScreen may warn because the installer is not code-signed: click "More info" → "Run anyway".

**Data**: everything runs locally; photos and data never leave your computer. Use **Backup / Restore** to move everything (photos, bags, boards, progress) as one zip.

**Install**: tested on EasyEDA Pro 4.1 (earlier versions untested). Download the `.eext` from the [JLC extension store](https://jlc-ext.com/item/nzxhj/bagscan) (search "BagScan") or [GitHub Releases](https://github.com/NingZiXi/BagScan/releases/latest), then **Advanced → Extensions → Extension Manager → Import** it, then open a PCB and use the top menu **BagScan → 打开料袋助手**.

License: Apache-2.0. Author: 宁子希.
