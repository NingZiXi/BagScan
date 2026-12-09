"""生成助手 exe 的图标 helper/bagscan.ico（源图 images/src/helper-icon.png，由 helper-icon.svg 渲染）。
助手图标和产品 Logo 是“继承”关系：同样的墨黑圆角底和铜色焊盘，去掉料袋，焊盘上方两道信号弧——在后台把手机连到电脑。
用法：python images/src/make_ico.py（render.sh 会顺带调用，需要 Pillow）"""
from pathlib import Path
from PIL import Image

here = Path(__file__).resolve().parent
src = Image.open(here / 'helper-icon.png').convert('RGBA')
imgs = [src.resize((n, n), Image.LANCZOS) for n in (16, 24, 32, 48, 64, 128, 256)]
out = here.parents[3] / 'helper' / 'bagscan.ico'
imgs[-1].save(out, format='ICO', sizes=[i.size for i in imgs], append_images=imgs[:-1])
print('ok', out)
