"""打包 KiCad 插件：生成 build/bagscan-kicad_v<版本>.zip，在 KiCad 的“扩展内容管理器 → 从文件安装”里装。

版本号和嘉立创扩展共用一个（plugins/jlceda/extension.json），bagscan_bridge.py 里的 VERSION 必须一致。
包的结构按 KiCad PCM（https://go.kicad.org/pcm/schemas/v2）：
  metadata.json
  plugins/      plugin.json、脚本、图标（KiCad 装到 3rdparty/plugins/<identifier>/）
  resources/icon.png
用法：python plugins/kicad/build.py
"""

from __future__ import annotations

import json
import re
import sys
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
FILES = ["plugin.json", "bagscan_bridge.py", "glb2obj.py", "requirements.txt"]
ICONS = ["icons/bagscan-24.png", "icons/bagscan-48.png"]


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    version = json.loads((ROOT / "plugins/jlceda/extension.json").read_text(encoding="utf-8"))["version"]
    bridge = (HERE / "bagscan_bridge.py").read_text(encoding="utf-8")
    m = re.search(r'^VERSION = "([^"]+)"', bridge, re.M)
    if not m or m.group(1) != version:
        print(f"bagscan_bridge.py 的 VERSION（{m and m.group(1)}）和 extension.json（{version}）不一致", file=sys.stderr)
        return 1
    plugin = json.loads((HERE / "plugin.json").read_text(encoding="utf-8"))

    meta = {
        "$schema": "https://go.kicad.org/pcm/schemas/v2",
        "name": "BagScan 料袋助手",
        "description": "扫一下立创料袋上的二维码，这袋要焊的位号在板子上全部亮出来",
        "description_full": (
            "手工焊板子时，随手拿一袋料扫一下，就知道它焊在哪些位号。\n\n"
            "- 扫码焊接：手机、USB 扫码枪扫立创料袋标签，或者输入 C 编号，板子图上标出要焊的位置，KiCad 里同步选中\n"
            "- 照片找料：整单料袋拍照，自动读出每一袋、按编号 / 型号 / 参数对上位号，焊的时候照片上圈出该拿哪袋\n"
            "- 真实板图 + 3D 器件，直接从 KiCad 当前打开的板子生成（包括没保存的修改）\n"
            "- 手机扫电脑上的二维码就能连上，不用装 App\n\n"
            "点 PCB 编辑器工具栏上的 BagScan 按钮，在浏览器里打开。需要先安装 BagScan 助手（目前只有 Windows 版）。\n"
            "KiCad 里要打开 API 服务：首选项 → 插件 → 启用 KiCad API。"
        ),
        "identifier": plugin["identifier"],
        "type": "plugin",
        "author": {"name": "宁子希", "contact": {"web": "https://github.com/NingZiXi/BagScan"}},
        "license": "Apache-2.0",
        "resources": {
            "homepage": "https://ningzixi.github.io/BagScan/",
            "Source code": "https://github.com/NingZiXi/BagScan",
        },
        "tags": ["bom", "assembly", "soldering", "lcsc", "jlcpcb"],
        "versions": [
            {
                "version": version,
                "status": "stable",
                "kicad_version": "10.0",
                "runtime": "ipc",
                "platforms": ["windows"],
            }
        ],
    }

    out_dir = HERE / "build"
    out_dir.mkdir(exist_ok=True)
    out = out_dir / f"bagscan-kicad_v{version}.zip"
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("metadata.json", json.dumps(meta, ensure_ascii=False, indent=2))
        for f in FILES + ICONS:
            z.write(HERE / f, f"plugins/{f}")
        z.write(HERE / "icons/bagscan-64.png", "resources/icon.png")
    print(f"已生成 {out}（{out.stat().st_size // 1024} KB，版本 {version}）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
