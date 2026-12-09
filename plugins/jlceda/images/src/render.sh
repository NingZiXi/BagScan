#!/usr/bin/env bash
# 渲染扩展图标和商店横幅（需要本机装有 Chrome 或 Edge，以及 Python Pillow）
# 用法：bash images/src/render.sh
set -e
cd "$(dirname "$0")"
CHROME="${CHROME:-/c/Program Files/Google/Chrome/Application/chrome.exe}"
[ -x "$CHROME" ] || CHROME="/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"
DIR="$(cygpath -w "$PWD" 2>/dev/null || pwd)"
"$CHROME" --headless=new --disable-gpu --hide-scrollbars --default-background-color=00000000 --window-size=1024,1024 --screenshot="$DIR\logo-raw.png" "file:///$DIR/logo.html" >/dev/null 2>&1
"$CHROME" --headless=new --disable-gpu --hide-scrollbars --default-background-color=00000000 --window-size=1024,1024 --screenshot="$DIR\helper-raw.png" "file:///$DIR/helper-icon.html" >/dev/null 2>&1
"$CHROME" --headless=new --disable-gpu --hide-scrollbars --window-size=1280,540 --virtual-time-budget=2000 --screenshot="$DIR\banner-raw.png" "file:///$DIR/banner.html" >/dev/null 2>&1
${PYTHON:-python} - <<'PY'
from PIL import Image
logo = Image.open('logo-raw.png').convert('RGBA').crop((0, 0, 1024, 1024))
logo.save('../logo.png', optimize=True)
Image.open('helper-raw.png').convert('RGBA').crop((0, 0, 1024, 1024)).save('helper-icon.png', optimize=True)
Image.open('banner-raw.png').convert('RGB').crop((0, 0, 1280, 540)).save('../banner.jpg', quality=90, optimize=True)
PY
rm -f logo-raw.png banner-raw.png helper-raw.png
${PYTHON:-python} make_ico.py
echo "已生成 images/logo.png、images/banner.jpg 和助手图标 helper/bagscan.ico"
