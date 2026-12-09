# plugins/kicad — KiCad 插件（M2，后续规划，先完善嘉立创版）

最低支持 **KiCad 10**。基于 IPC API 和 [kicad-python](https://pypi.org/project/kicad-python/)（kipy），不使用将在 KiCad 11 移除的 SWIG `pcbnew`。

KiCad 的插件不能嵌网页面板，所以核心网页在浏览器里打开，由 BagScan 助手（`helper/`，端口 5190）提供；插件只负责：

- PCB 编辑器工具栏上的 BagScan 按钮：确认助手在运行，读当前板子交给助手，打开浏览器。
- 读取封装：位号、值、层、坐标、角度、焊盘与外形、自定义字段（MPN / LCSC），转成 `board.json`。
- 双向选中（常驻小进程）：
  - 网页 → KiCad：`board.add_to_selection`
  - KiCad → 网页：轮询 `board.get_selection`
- 真实板图：`kicad-cli` 导出 Gerber，交给核心应用现有的板图渲染。

KiCad 没有“缩放到元件”的接口，定位在我们自己的焊接视图里完成。分步计划见 [docs/plan.md](../../docs/plan.md) 的“KiCad 版规划”；验证脚本见 `spikes/m0/kspike*.py`。

现在不装插件也能用：在核心网页里直接导入 `.kicad_pcb` 文件（`app/src/lib/kicadPcb.ts`）。
