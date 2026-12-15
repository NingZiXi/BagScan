"""打包 KiCad 插件：生成 build/bagscan-kicad_v<版本>.zip，在 KiCad 的“扩展内容管理器 → 从文件安装”里装。

版本号和嘉立创扩展共用一个（plugins/jlceda/extension.json），bagscan_bridge.py 里的 VERSION 必须一致。
包的结构按 KiCad PCM（https://go.kicad.org/pcm/schemas/v2）：
  metadata.json
  plugins/      plugin.json、脚本、图标（KiCad 装到 3rdparty/plugins/<identifier>/）
  plugins/vendor/  kicad-python 和它的依赖（Windows、Python 3.11 的 wheel 解开）
  resources/icon.png
用法：python plugins/kicad/build.py

为什么带上 vendor/：KiCad 装 IPC 插件时用 `pip install --isolated` 从 pypi.org 装 requirements.txt，
不认 pip.ini 里配的国内镜像；国内网络下要装好几分钟甚至装不上，装完之前工具栏上根本没有按钮。
KiCad 10 在 Windows 上自带 Python 3.11，所以把依赖直接打进包里，包里的 requirements.txt 只留一个本来就装着的 pip。
"""

from __future__ import annotations

import hashlib
import json
import re
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
FILES = ["plugin.json", "bagscan_bridge.py", "glb2obj.py"]

# kicad-python 和全部依赖，钉死版本（KiCad 10.0.7 实际装出来的那一套）
VENDOR = [
    "kicad-python==0.9.3",
    "protobuf==5.29.6",
    "pynng==0.9.0",
    "cffi==2.1.1",
    "pycparser==3.12",
    "sniffio==1.3.1",
    "jsonschema==4.26.0",
    "jsonschema-specifications==2025.9.1",
    "referencing==0.37.0",
    "rpds-py==2026.9.1",
    "attrs==26.1.0",
    "typing_extensions==4.16.0",
    "zstandard==0.25.0",
]
# 包里的 requirements.txt：Python 3.11 上什么都不用下载；万一以后 KiCad 换了 Python 版本，带的二进制用不了，再从网上装。
# 只能写 ASCII：中文 Windows 上 pip 按 GBK 读这个文件，有中文会直接报错，KiCad 就不显示按钮
PACKAGED_REQUIREMENTS = """# Dependencies are bundled in vendor/ (Windows, Python 3.11); nothing to download here.
pip
kicad-python>=0.7.0; python_version != "3.11"
"""


def vendor_dir() -> Path:
    """下载 VENDOR 里的 wheel 解到 build/ 下（按版本列表缓存），返回目录"""
    key = hashlib.sha1(" ".join(VENDOR).encode()).hexdigest()[:10]
    d = HERE / "build" / f"vendor-{key}"
    if (d / "kipy").is_dir():
        return d
    shutil.rmtree(d, ignore_errors=True)
    subprocess.run(
        [sys.executable, "-m", "pip", "install", "--quiet", "--disable-pip-version-check",
         "--target", str(d), "--platform", "win_amd64", "--python-version", "3.11",
         "--implementation", "cp", "--abi", "cp311", "--only-binary", ":all:", "--no-deps", "--no-compile", *VENDOR],
        check=True,
    )
    shutil.rmtree(d / "bin", ignore_errors=True)
    return d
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

    # KiCad 官方插件库要求包的信息用英文（界面可以是别的语言，但要写明）
    meta = {
        "$schema": "https://go.kicad.org/pcm/schemas/v2",
        "name": "BagScan",
        "description": "Scan the QR code on an LCSC/JLCPCB parts bag and see every reference on the board where that part goes",
        "description_full": (
            "For hand-assembling boards: pick up any bag of parts, scan it, and BagScan highlights where it goes.\n\n"
            "- Scan & solder: scan the label on an LCSC parts bag with your phone or a USB barcode scanner, "
            "or type the C number. The matching references are marked on the board view and selected in KiCad.\n"
            "- Find parts by photo: photograph all your bags at once. BagScan reads every label offline and matches "
            "bags to references by part number, model and value, then circles which bag to pick while you solder.\n"
            "- Real board render and 3D parts, generated from the board open in KiCad (including unsaved changes).\n"
            "- Connect a phone by scanning a QR code on the PC. No app to install.\n\n"
            "Click the BagScan button on the PCB Editor toolbar to open the BagScan window. "
            "The user interface is available in English and Simplified Chinese.\n\n"
            "Requirements: Windows; the free BagScan Helper (open source, same repository) must be installed; "
            "enable the API in Preferences > Plugins > Enable KiCad API (otherwise the toolbar button does not appear). "
            "Everything runs locally; nothing is uploaded."
        ),
        "identifier": plugin["identifier"],
        "type": "plugin",
        "author": {"name": "Ning Zixi", "contact": {"web": "https://github.com/NingZiXi/BagScan"}},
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
        z.writestr("plugins/requirements.txt", PACKAGED_REQUIREMENTS.encode("ascii"))  # 有非 ASCII 就在这里报错
        vd = vendor_dir()
        for f in sorted(vd.rglob("*")):
            if f.is_file() and "__pycache__" not in f.parts:
                z.write(f, "plugins/vendor/" + f.relative_to(vd).as_posix())
        z.write(HERE / "icons/bagscan-64.png", "resources/icon.png")
        install_size = sum(i.file_size for i in z.infolist())
    print(f"已生成 {out}（{out.stat().st_size // 1024} KB，版本 {version}）")

    # 提交到 KiCad 官方插件库（gitlab.com/kicad/addons/metadata）用的 metadata.json：
    # 比包里的多下载地址、大小和 SHA256，只能对着发布出去的那个 zip 算，所以和 zip 一起由 CI 生成、一起发布
    repo_meta = json.loads(json.dumps(meta))
    repo_meta["versions"][0].update(
        {
            "download_url": f"https://github.com/NingZiXi/BagScan/releases/download/v{version}/{out.name}",
            "download_sha256": hashlib.sha256(out.read_bytes()).hexdigest(),
            "download_size": out.stat().st_size,
            "install_size": install_size,
        }
    )
    pcm = out_dir / f"bagscan-kicad_v{version}.pcm-metadata.json"
    pcm.write_text(json.dumps(repo_meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"已生成 {pcm}（提交到 KiCad 官方插件库用）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
