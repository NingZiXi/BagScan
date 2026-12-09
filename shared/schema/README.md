# shared/schema — 数据格式

核心应用和两个插件之间交换数据的 JSON Schema，M1 时定稿。

| 文件 | 内容 |
|---|---|
| `inventory.schema.json` | 料袋库：照片、料袋框、二维码字段（on / pc / pm / qty / pdi）、人工备注 |
| `board.schema.json` | 板子：位号、层、坐标、角度、封装外形、值、C 编号、MPN、来源（kicad / jlceda / csv） |
| `session.schema.json` | 进度：料袋与位号的匹配结果、替代确认、已取、已焊 |

坐标统一用毫米，从板子左上角起算，Y 轴向下。各插件负责单位换算：KiCad 原始单位是 nm，嘉立创是 mil。
