# 生成 README 里的两张动画 SVG（hero.svg、phone.svg）。
# 用法：python docs/readme/make_svgs.py
# 动画全是 SVG 里的 CSS（GitHub 用 <img> 显示 SVG 时会播放，但不跑脚本），一轮 T 秒循环。
import random
from pathlib import Path

OUT = Path(__file__).parent
FONT = "-apple-system,'Segoe UI','PingFang SC','Hiragino Sans GB','Microsoft YaHei','Noto Sans CJK SC',sans-serif"
MONO = "ui-monospace,'SF Mono','Cascadia Mono',Consolas,monospace"

INK = '#1b1c1f'
CARD = '#24262b'
EDGE = '#34373e'
PAPER = '#f3f2ee'
MUTED = '#8b8c90'
BRAND = '#e8772e'
OK = '#22c55e'
BOARD = '#2a47a0'
SILK = '#6f8ad6'
PAD = '#c8a65a'


def kf(name, stops):
    """stops: [(百分比, 'css')]"""
    body = ' '.join(f'{p}%{{{css}}}' for p, css in stops)
    return f'@keyframes {name}{{{body}}}'


def anim(name, T):
    return f'animation:{name} {T}s linear infinite both;'


def qr(x, y, size, seed, fg=INK):
    """假二维码：三个定位角 + 随机模块"""
    n = 11
    m = size / n
    rnd = random.Random(seed)
    out = []
    finder = set()
    for fx, fy in [(0, 0), (n - 3, 0), (0, n - 3)]:
        for i in range(3):
            for j in range(3):
                finder.add((fx + i, fy + j))
        out.append(f'<rect x="{x + fx * m:.1f}" y="{y + fy * m:.1f}" width="{3 * m:.1f}" height="{3 * m:.1f}" rx="{m * .5:.1f}" fill="{fg}"/>')
        out.append(f'<rect x="{x + (fx + 1) * m - m * .35:.1f}" y="{y + (fy + 1) * m - m * .35:.1f}" width="{m * 1.7:.1f}" height="{m * 1.7:.1f}" rx="{m * .3:.1f}" fill="#fff"/>')
        out.append(f'<rect x="{x + (fx + 1) * m:.1f}" y="{y + (fy + 1) * m:.1f}" width="{m:.1f}" height="{m:.1f}" fill="{fg}"/>')
    for i in range(n):
        for j in range(n):
            if (i, j) in finder or (i < 4 and j < 4) or (i > n - 5 and j < 4) or (i < 4 and j > n - 5):
                continue
            if rnd.random() < .48:
                out.append(f'<rect x="{x + i * m:.1f}" y="{y + j * m:.1f}" width="{m:.1f}" height="{m:.1f}" fill="{fg}"/>')
    return ''.join(out)


def pads(x, y, rot, fill=PAD, w=4, h=5, gap=3):
    """0402 一对焊盘，中心 (x, y)"""
    if rot:
        return (f'<rect x="{x - h / 2:.1f}" y="{y - gap / 2 - w:.1f}" width="{h}" height="{w}" rx="1" fill="{fill}"/>'
                f'<rect x="{x - h / 2:.1f}" y="{y + gap / 2:.1f}" width="{h}" height="{w}" rx="1" fill="{fill}"/>')
    return (f'<rect x="{x - gap / 2 - w:.1f}" y="{y - h / 2:.1f}" width="{w}" height="{h}" rx="1" fill="{fill}"/>'
            f'<rect x="{x + gap / 2:.1f}" y="{y - h / 2:.1f}" width="{w}" height="{h}" rx="1" fill="{fill}"/>')


def board(x, y, w, h, targets, seed, scale=1.0):
    """板子：底色、丝印、一颗 QFP、一些散的 0402；targets 里的位置另外画（返回不含 targets）"""
    rnd = random.Random(seed)
    s = scale
    out = [f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{8 * s:.0f}" fill="{BOARD}"/>']
    # 安装孔
    for cx, cy in [(x + 10 * s, y + 10 * s), (x + w - 10 * s, y + 10 * s), (x + 10 * s, y + h - 10 * s), (x + w - 10 * s, y + h - 10 * s)]:
        out.append(f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="{4.5 * s:.1f}" fill="{PAD}"/><circle cx="{cx:.1f}" cy="{cy:.1f}" r="{2 * s:.1f}" fill="{INK}"/>')
    # QFP
    qx, qy, qs = x + w * .5 - 20 * s, y + h * .38 - 20 * s, 40 * s
    out.append(f'<rect x="{qx:.1f}" y="{qy:.1f}" width="{qs:.1f}" height="{qs:.1f}" rx="{2 * s:.1f}" fill="none" stroke="{SILK}" stroke-width="1" opacity=".7"/>')
    for k in range(8):
        o = (6 + k * 4) * s
        out.append(f'<rect x="{qx + o - 1 * s:.1f}" y="{qy - 6 * s:.1f}" width="{2 * s:.1f}" height="{4 * s:.1f}" fill="{PAD}"/>')
        out.append(f'<rect x="{qx + o - 1 * s:.1f}" y="{qy + qs + 2 * s:.1f}" width="{2 * s:.1f}" height="{4 * s:.1f}" fill="{PAD}"/>')
        out.append(f'<rect x="{qx - 6 * s:.1f}" y="{qy + o - 1 * s:.1f}" width="{4 * s:.1f}" height="{2 * s:.1f}" fill="{PAD}"/>')
        out.append(f'<rect x="{qx + qs + 2 * s:.1f}" y="{qy + o - 1 * s:.1f}" width="{4 * s:.1f}" height="{2 * s:.1f}" fill="{PAD}"/>')
    # 连接器
    cy = y + h - 26 * s
    out.append(f'<rect x="{x + w * .5 - 34 * s:.1f}" y="{cy - 7 * s:.1f}" width="{68 * s:.1f}" height="{14 * s:.1f}" rx="{2 * s:.1f}" fill="none" stroke="{SILK}" opacity=".7"/>')
    for k in range(6):
        out.append(f'<circle cx="{x + w * .5 - 25 * s + k * 10 * s:.1f}" cy="{cy:.1f}" r="{3 * s:.1f}" fill="{PAD}"/>')
    # 散的小料
    taken = [(t[0], t[1]) for t in targets]
    placed = 0
    tries = 0
    while placed < 26 and tries < 600:
        tries += 1
        px = x + rnd.uniform(18 * s, w - 18 * s)
        py = y + rnd.uniform(18 * s, h - 42 * s)
        if qx - 14 * s < px < qx + qs + 14 * s and qy - 14 * s < py < qy + qs + 14 * s:
            continue
        if any(abs(px - a) < 16 * s and abs(py - b) < 14 * s for a, b in taken):
            continue
        taken.append((px, py))
        out.append(pads(px, py, rnd.random() < .4, w=4 * s, h=5 * s, gap=3 * s))
        placed += 1
    return ''.join(out)


def svg(w, h, title, css, body):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img" aria-label="{title}">'
            f'<title>{title}</title><style>text{{font-family:{FONT}}}.m{{font-family:{MONO}}}'
            f'.a{{transform-box:fill-box;transform-origin:center}}.l{{transform-box:fill-box;transform-origin:left center}}{css}</style>{body}</svg>\n')


# ---------------------------------------------------------------- hero
def hero():
    T = 10
    W, H = 960, 500
    css, b = [], []
    b.append(f'<rect width="{W}" height="{H}" rx="20" fill="{PAPER}"/>')
    # 点阵底纹
    b.append('<defs><pattern id="dots" width="16" height="16" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="#000" opacity=".06"/></pattern>'
             f'<clipPath id="scr"><rect x="74" y="46" width="176" height="352" rx="22"/></clipPath></defs>')
    b.append(f'<rect width="{W}" height="{H}" rx="20" fill="url(#dots)"/>')

    # ---- 手机：扫标签
    b.append(f'<rect x="64" y="36" width="196" height="372" rx="30" fill="{INK}"/>')
    b.append(f'<rect x="74" y="46" width="176" height="352" rx="22" fill="{PAPER}"/>')
    b.append(f'<rect x="137" y="54" width="50" height="6" rx="3" fill="#2a2c31"/>')
    b.append(f'<g clip-path="url(#scr)">')
    b.append(f'<text x="92" y="88" font-size="14" font-weight="700" fill="{INK}">扫一袋</text>')
    b.append(f'<text x="92" y="106" font-size="11" fill="{MUTED}">拍它的标签</text>')
    # 标签
    b.append(f'<rect x="92" y="120" width="140" height="168" rx="8" fill="#fff" stroke="#e4e1da"/>')
    b.append(f'<path d="M92 138h140" stroke="#d2cec5" stroke-dasharray="4 3"/>')
    b.append(f'<rect x="100" y="126" width="34" height="6" rx="3" fill="#d2cec5"/>')
    b.append(qr(104, 150, 60, 7))
    for i, ww in enumerate([44, 32, 40, 26]):
        b.append(f'<rect x="174" y="{152 + i * 14}" width="{ww}" height="6" rx="3" fill="#d9d6ce"/>')
    b.append(f'<text x="104" y="234" font-size="10" fill="{INK}" class="m">C2906982</text>')
    b.append(f'<text x="104" y="250" font-size="10" fill="{MUTED}">100nF ±10% 50V</text>')
    b.append(f'<text x="104" y="266" font-size="10" fill="{MUTED}">0402 · 数量 100</text>')
    # 取景框角
    c = []
    for (x, y, dx, dy) in [(98, 144, 1, 1), (170, 144, -1, 1), (98, 216, 1, -1), (170, 216, -1, -1)]:
        c.append(f'<path d="M{x} {y + 10 * dy}V{y}H{x + 10 * dx}" fill="none" stroke="{BRAND}" stroke-width="3" stroke-linecap="round"/>')
    b.append(f'<g class="brk">{"".join(c)}</g>')
    css.append('.brk{' + anim('brk', T) + '}' + kf('brk', [(0, 'opacity:1'), (18, 'opacity:1'), (22, 'opacity:0'), (97, 'opacity:0'), (100, 'opacity:1')]))
    b.append(f'<rect class="scan" x="100" y="146" width="68" height="3" rx="1.5" fill="{BRAND}"/>')
    css.append('.scan{' + anim('scan', T) + '}' + kf('scan', [(0, 'transform:translateY(0);opacity:0'), (2, 'opacity:1'), (9, 'transform:translateY(64px)'), (16, 'transform:translateY(0)'), (18, 'opacity:1'), (19, 'opacity:0;transform:translateY(0)'), (100, 'opacity:0')]))
    # 读出来的结果
    b.append(f'<g class="chip"><rect x="86" y="304" width="152" height="70" rx="12" fill="{INK}"/>'
             f'<text x="100" y="332" font-size="16" font-weight="700" fill="#fff" class="m">C2906982</text>'
             f'<text x="100" y="354" font-size="11" fill="#b9b6ae">100nF · 0402 · 焊 6 个位置</text>'
             f'<circle cx="220" cy="326" r="9" fill="{BRAND}"/><path d="M215.5 326.5l3 3 6-6" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></g>')
    css.append('.chip{' + anim('chip', T) + '}' + kf('chip', [(0, 'opacity:0;transform:translateY(8px)'), (17, 'opacity:0;transform:translateY(8px)'), (21, 'opacity:1;transform:translateY(0)'), (94, 'opacity:1;transform:translateY(0)'), (98, 'opacity:0')]))
    b.append('</g>')

    # ---- 连线
    def flow(name, x1, x2, y, s, e):
        b.append(f'<path d="M{x1} {y}H{x2}" stroke="#d2cec5" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round"/>')
        b.append(f'<circle class="{name}" cx="{x1}" cy="{y}" r="4" fill="{BRAND}"/>')
        css.append(f'.{name}{{' + anim(name, T) + '}' + kf(name, [(0, 'opacity:0;transform:translateX(0)'), (s, 'opacity:0;transform:translateX(0)'), (s + 1, 'opacity:1'), (e - 1, 'opacity:1'), (e, f'opacity:0;transform:translateX({x2 - x1}px)'), (100, f'opacity:0;transform:translateX({x2 - x1}px)')]))

    flow('f1', 266, 286, 222, 19, 25)
    flow('f2', 650, 670, 222, 33, 39)

    # ---- 料袋照片
    b.append(f'<rect x="292" y="36" width="352" height="372" rx="16" fill="#fff" stroke="#e4e1da"/>')
    b.append(f'<text x="316" y="66" font-size="12" font-weight="600" fill="{MUTED}">桌上的料袋照片</text>')
    tones = ['#dfe3e8', '#e7e2d6', '#d8e0d6', '#e3dde6', '#dfe3e8', '#e8e4da', '#d9dfe6', '#e5e1d8', '#dde3dc']
    rnd = random.Random(3)
    target = 5
    others = []
    tb = None
    for i in range(9):
        r, cc = divmod(i, 3)
        x, y = 322 + cc * 102, 82 + r * 104
        rot = rnd.uniform(-4, 4)
        g = (f'<g transform="rotate({rot:.1f} {x + 46} {y + 46})"><rect x="{x}" y="{y}" width="92" height="92" rx="6" fill="{tones[i]}" stroke="#000" stroke-opacity=".08"/>'
             f'<rect x="{x}" y="{y + 8}" width="92" height="3" fill="#000" opacity=".08"/>'
             f'<rect x="{x + 12}" y="{y + 22}" width="68" height="50" rx="3" fill="#fff"/>'
             + qr(x + 17, y + 28, 22, 100 + i) +
             f'<rect x="{x + 45}" y="{y + 30}" width="28" height="4" rx="2" fill="#d9d6ce"/>'
             f'<rect x="{x + 45}" y="{y + 39}" width="20" height="4" rx="2" fill="#d9d6ce"/>'
             f'<rect x="{x + 17}" y="{y + 58}" width="50" height="4" rx="2" fill="#d9d6ce"/></g>')
        if i == target:
            tb = (x, y, rot)
            b.append(f'<g>{g}</g>')
        else:
            others.append(g)
    b.insert(len(b) - 1, f'<g class="dim">{"".join(others)}</g>')
    css.append('.dim{' + anim('dim', T) + '}' + kf('dim', [(0, 'opacity:1'), (25, 'opacity:1'), (29, 'opacity:.28'), (94, 'opacity:.28'), (99, 'opacity:1')]))
    x, y, rot = tb
    b.append(f'<g transform="rotate({rot:.1f} {x + 46} {y + 46})"><g class="ring a"><rect x="{x - 7}" y="{y - 7}" width="106" height="106" rx="11" fill="none" stroke="{BRAND}" stroke-width="3"/>'
             f'<rect x="{x + 10}" y="{y - 30}" width="72" height="22" rx="11" fill="{BRAND}"/>'
             f'<text x="{x + 46}" y="{y - 15}" text-anchor="middle" font-size="12" font-weight="700" fill="#fff">就是这袋</text></g></g>')
    css.append('.ring{' + anim('ring', T) + '}' + kf('ring', [(0, 'opacity:0;transform:scale(1.18)'), (25, 'opacity:0;transform:scale(1.18)'), (29, 'opacity:1;transform:scale(1)'), (32, 'transform:scale(1.05)'), (35, 'transform:scale(1)'), (94, 'opacity:1;transform:scale(1)'), (98, 'opacity:0')]))

    # ---- 板子
    b.append(f'<rect x="676" y="36" width="220" height="372" rx="16" fill="#fff" stroke="#e4e1da"/>')
    b.append(f'<text x="700" y="66" font-size="12" font-weight="600" fill="{MUTED}">板子</text>')
    bx, by, bw, bh = 694, 82, 184, 260
    tg = [(716, 108, 0), (850, 112, 1), (722, 214, 1), (852, 232, 0), (742, 292, 0), (834, 300, 1)]
    b.append(board(bx, by, bw, bh, tg, 11))
    for i, (px, py, rr) in enumerate(tg):
        b.append(pads(px, py, rr))
        s0 = 40 + i * 3
        g0 = 64 + i * 2.5
        b.append(f'<g class="po{i}"><circle cx="{px}" cy="{py}" r="11" fill="{BRAND}" opacity=".35"/>{pads(px, py, rr, "#fff")}</g>')
        b.append(f'<circle class="pr{i} a" cx="{px}" cy="{py}" r="9" fill="none" stroke="{BRAND}" stroke-width="2"/>')
        b.append(f'<g class="pg{i}"><circle cx="{px}" cy="{py}" r="11" fill="{OK}" opacity=".35"/>{pads(px, py, rr, "#fff")}</g>')
        css.append(f'.po{i}{{' + anim(f'po{i}', T) + '}' + kf(f'po{i}', [(0, 'opacity:0'), (s0, 'opacity:0'), (s0 + 1.5, 'opacity:1'), (94, 'opacity:1'), (98, 'opacity:0')]))
        css.append(f'.pr{i}{{' + anim(f'pr{i}', T) + '}' + kf(f'pr{i}', [(0, 'opacity:0;transform:scale(1)'), (s0, 'opacity:0;transform:scale(1)'), (s0 + 1, 'opacity:1;transform:scale(1)'), (s0 + 9, 'opacity:0;transform:scale(2.6)'), (100, 'opacity:0;transform:scale(2.6)')]))
        css.append(f'.pg{i}{{' + anim(f'pg{i}', T) + '}' + kf(f'pg{i}', [(0, 'opacity:0'), (g0, 'opacity:0'), (g0 + 1.5, 'opacity:1'), (94, 'opacity:1'), (98, 'opacity:0')]))
    b.append(f'<text class="st1" x="786" y="380" text-anchor="middle" font-size="14" font-weight="700" fill="{BRAND}">焊到 6 个位置</text>')
    b.append(f'<text class="st2" x="786" y="380" text-anchor="middle" font-size="14" font-weight="700" fill="{OK}">6 / 6 焊好了</text>')
    b.append(f'<text class="st0" x="786" y="380" text-anchor="middle" font-size="13" fill="{MUTED}">等你扫一袋</text>')
    css.append('.st0{' + anim('st0', T) + '}' + kf('st0', [(0, 'opacity:1'), (38, 'opacity:1'), (40, 'opacity:0'), (97, 'opacity:0'), (100, 'opacity:1')]))
    css.append('.st1{' + anim('st1', T) + '}' + kf('st1', [(0, 'opacity:0'), (41, 'opacity:0'), (44, 'opacity:1'), (76, 'opacity:1'), (78, 'opacity:0'), (100, 'opacity:0')]))
    css.append('.st2{' + anim('st2', T) + '}' + kf('st2', [(0, 'opacity:0'), (78, 'opacity:0'), (80, 'opacity:1'), (94, 'opacity:1'), (98, 'opacity:0')]))

    # ---- 步骤条
    steps = [(162, '扫一袋标签', 0, 19), (468, '照片里圈出这袋', 24, 33), (786, '板子上亮出位号', 38, 80)]
    for i, (cx, label, s, e) in enumerate(steps):
        b.append(f'<circle cx="{cx - 64}" cy="{441}" r="11" fill="#e4e1da"/><text x="{cx - 64}" y="{445.5}" text-anchor="middle" font-size="12" font-weight="700" fill="{INK}">{i + 1}</text>')
        b.append(f'<text x="{cx - 46}" y="{446}" font-size="15" font-weight="600" fill="{INK}">{label}</text>')
        b.append(f'<rect x="{cx - 75}" y="464" width="150" height="3" rx="1.5" fill="#e4e1da"/>')
        b.append(f'<rect class="sb{i} l" x="{cx - 75}" y="464" width="150" height="3" rx="1.5" fill="{BRAND}"/>')
        css.append(f'.sb{i}{{' + anim(f'sb{i}', T) + '}' + kf(f'sb{i}', [(0, 'transform:scaleX(0);opacity:1'), (s, 'transform:scaleX(0)'), (e, 'transform:scaleX(1)'), (95, 'transform:scaleX(1);opacity:1'), (99, 'transform:scaleX(1);opacity:0'), (100, 'transform:scaleX(0);opacity:0')]))

    return svg(W, H, 'BagScan：扫一袋标签，照片里圈出这袋，板子上亮出要焊的位号', ''.join(css), ''.join(b))


# ---------------------------------------------------------------- phone
def phone():
    T = 9
    W, H = 960, 460
    css, b = [], []
    b.append(f'<rect width="{W}" height="{H}" rx="20" fill="{PAPER}"/>')
    b.append('<defs><pattern id="d2" width="16" height="16" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="#000" opacity=".06"/></pattern>'
             '<clipPath id="ps"><rect x="390" y="40" width="180" height="380" rx="24"/></clipPath></defs>')
    b.append(f'<rect width="{W}" height="{H}" rx="20" fill="url(#d2)"/>')
    # 手机
    b.append(f'<rect x="378" y="28" width="204" height="404" rx="34" fill="{INK}"/>')
    b.append(f'<rect x="390" y="40" width="180" height="380" rx="24" fill="{PAPER}"/>')
    b.append('<g clip-path="url(#ps)">')
    # 顶栏
    b.append(f'<rect x="390" y="40" width="180" height="80" fill="{INK}"/>')
    b.append(f'<rect x="455" y="48" width="50" height="6" rx="3" fill="#2a2c31"/>')
    b.append(f'<text x="404" y="76" font-size="10" font-weight="600" fill="{BRAND}">扫码焊接</text>')
    b.append(f'<text x="404" y="94" font-size="13" font-weight="700" fill="#fff">主控板 v0.2</text>')
    b.append(f'<rect x="404" y="104" width="152" height="4" rx="2" fill="#3a3d44"/>')
    b.append(f'<rect class="pbar l" x="404" y="104" width="152" height="4" rx="2" fill="{BRAND}"/>')
    css.append('.pbar{' + anim('pbar', T) + '}' + kf('pbar', [(0, 'transform:scaleX(.18)'), (66, 'transform:scaleX(.18)'), (72, 'transform:scaleX(.34)'), (96, 'transform:scaleX(.34)'), (100, 'transform:scaleX(.18)')]))
    b.append(f'<text class="cnt0" x="556" y="94" text-anchor="end" font-size="10" fill="#b9b6ae">12/66</text>')
    b.append(f'<text class="cnt1" x="556" y="94" text-anchor="end" font-size="10" fill="#fff">18/66</text>')
    css.append('.cnt0{' + anim('cnt0', T) + '}' + kf('cnt0', [(0, 'opacity:1'), (68, 'opacity:1'), (69, 'opacity:0'), (98, 'opacity:0'), (99, 'opacity:1')]))
    css.append('.cnt1{' + anim('cnt1', T) + '}' + kf('cnt1', [(0, 'opacity:0'), (68, 'opacity:0'), (69, 'opacity:1'), (98, 'opacity:1'), (99, 'opacity:0')]))

    # 状态 A：取景
    a = [f'<rect x="400" y="132" width="160" height="220" rx="12" fill="#2a2c31"/>',
         f'<g transform="rotate(-6 480 236)"><rect x="428" y="176" width="104" height="120" rx="6" fill="#fff"/>',
         qr(442, 192, 44, 21), '</g>',
         f'<text x="480" y="334" text-anchor="middle" font-size="10" fill="#b9b6ae">对准标签上的二维码</text>']
    cc = []
    for (x, y, dx, dy) in [(432, 182, 1, 1), (528, 182, -1, 1), (432, 290, 1, -1), (528, 290, -1, -1)]:
        cc.append(f'<path d="M{x} {y + 12 * dy}V{y}H{x + 12 * dx}" fill="none" stroke="{BRAND}" stroke-width="3" stroke-linecap="round"/>')
    a.append(''.join(cc))
    a.append(f'<rect class="sl" x="436" y="186" width="88" height="3" rx="1.5" fill="{BRAND}"/>')
    css.append('.sl{' + anim('sl', T) + '}' + kf('sl', [(0, 'transform:translateY(0)'), (12, 'transform:translateY(96px)'), (24, 'transform:translateY(0)'), (100, 'transform:translateY(0)')]))
    b.append(f'<g class="sa">{"".join(a)}</g>')
    css.append('.sa{' + anim('sa', T) + '}' + kf('sa', [(0, 'opacity:1'), (26, 'opacity:1'), (29, 'opacity:0'), (97, 'opacity:0'), (100, 'opacity:1')]))

    # 状态 B：结果
    tg = [(422, 168, 0), (536, 166, 1), (430, 236, 1), (534, 246, 0), (452, 270, 0), (512, 276, 1)]
    refs = ['C4', 'C27', 'C28', 'C29', 'C30', 'C31']
    bb = [f'<text x="404" y="142" font-size="15" font-weight="700" fill="{INK}" class="m">C2906982</text>',
          f'<text x="404" y="158" font-size="10" fill="{MUTED}">100nF · 0402 · 焊到 6 个位置</text>',
          board(404, 166, 152, 130, tg, 5, scale=.8)]
    for i, (px, py, rr) in enumerate(tg):
        bb.append(f'<g class="qo">{pads(px, py, rr, "#ff4d3d", w=3.4, h=4.2, gap=2.6)}<circle cx="{px}" cy="{py}" r="8" fill="none" stroke="#ff4d3d" stroke-width="1.5"/></g>')
        bb.append(f'<g class="qg">{pads(px, py, rr, OK, w=3.4, h=4.2, gap=2.6)}<circle cx="{px}" cy="{py}" r="8" fill="none" stroke="{OK}" stroke-width="1.5"/></g>')
    for i, r in enumerate(refs):
        x = 404 + (i % 3) * 52
        y = 306 + (i // 3) * 24
        bb.append(f'<rect x="{x}" y="{y}" width="48" height="20" rx="10" fill="#fff" stroke="#e4e1da"/>'
                  f'<text x="{x + 24}" y="{y + 14}" text-anchor="middle" font-size="10" font-weight="600" fill="{INK}" class="m">{r}</text>'
                  f'<g class="qg"><rect x="{x}" y="{y}" width="48" height="20" rx="10" fill="{OK}"/>'
                  f'<text x="{x + 24}" y="{y + 14}" text-anchor="middle" font-size="10" font-weight="600" fill="#fff" class="m">✓ {r}</text></g>')
    b.append(f'<g class="sbk">{"".join(bb)}</g>')
    css.append('.sbk{' + anim('sbk', T) + '}' + kf('sbk', [(0, 'opacity:0'), (28, 'opacity:0'), (31, 'opacity:1'), (95, 'opacity:1'), (98, 'opacity:0')]))
    css.append('.qo{' + anim('qo', T) + '}' + kf('qo', [(0, 'opacity:0'), (32, 'opacity:0'), (34, 'opacity:1'), (40, 'opacity:.35'), (46, 'opacity:1'), (52, 'opacity:.35'), (58, 'opacity:1'), (100, 'opacity:1')]))
    css.append('.qg{' + anim('qg', T) + '}' + kf('qg', [(0, 'opacity:0'), (64, 'opacity:0'), (66, 'opacity:1'), (95, 'opacity:1'), (98, 'opacity:0')]))

    # 底部按钮
    b.append(f'<g class="btn a"><rect x="402" y="362" width="156" height="44" rx="12" fill="{INK}"/>'
             f'<text class="bt0" x="480" y="389" text-anchor="middle" font-size="14" font-weight="700" fill="#fff">扫一袋</text>'
             f'<text class="bt1" x="480" y="389" text-anchor="middle" font-size="14" font-weight="700" fill="#fff">焊好了</text></g>')
    css.append('.btn{' + anim('btn', T) + '}' + kf('btn', [(0, 'transform:scale(1)'), (62, 'transform:scale(1)'), (63.5, 'transform:scale(.95)'), (65, 'transform:scale(1)'), (100, 'transform:scale(1)')]))
    css.append('.bt0{' + anim('bt0', T) + '}' + kf('bt0', [(0, 'opacity:1'), (28, 'opacity:1'), (30, 'opacity:0'), (66, 'opacity:0'), (68, 'opacity:1'), (100, 'opacity:1')]))
    css.append('.bt1{' + anim('bt1', T) + '}' + kf('bt1', [(0, 'opacity:0'), (28, 'opacity:0'), (30, 'opacity:1'), (66, 'opacity:1'), (68, 'opacity:0'), (100, 'opacity:0')]))
    # 手指点按
    b.append(f'<circle class="tap a" cx="500" cy="384" r="14" fill="{BRAND}" opacity=".0"/>')
    css.append('.tap{' + anim('tap', T) + '}' + kf('tap', [(0, 'opacity:0;transform:scale(.4)'), (60, 'opacity:0;transform:scale(.4)'), (62, 'opacity:.55;transform:scale(.8)'), (66, 'opacity:0;transform:scale(2.2)'), (100, 'opacity:0;transform:scale(2.2)')]))
    # 撤销提示
    b.append(f'<g class="toast"><rect x="398" y="124" width="164" height="32" rx="10" fill="{INK}"/>'
             f'<text x="410" y="144" font-size="10" fill="#f3f2ee">勾了 6 个位号</text>'
             f'<rect x="508" y="130" width="46" height="20" rx="6" fill="#fff" opacity=".14"/>'
             f'<text x="531" y="144" text-anchor="middle" font-size="10" font-weight="700" fill="#fff">撤销</text></g>')
    css.append('.toast{' + anim('toast', T) + '}' + kf('toast', [(0, 'opacity:0;transform:translateY(-6px)'), (66, 'opacity:0;transform:translateY(-6px)'), (69, 'opacity:1;transform:translateY(0)'), (90, 'opacity:1;transform:translateY(0)'), (94, 'opacity:0')]))
    b.append('</g>')

    # 两边的说明
    notes = [
        (64, 104, 'end', '1', '拍标签', '读出 C 编号；二维码糊了可以手输', 0, 28),
        (64, 250, 'end', '2', '板子图上亮出位置', '这袋要焊的位号全部标红', 30, 62),
        (626, 104, 'start', '3', '焊好了，点一下', '进度同步到电脑，5 秒内能撤销', 62, 96),
        (626, 250, 'start', '4', '点板子上的器件', '反过来查它用哪袋；也能直接输位号', -1, -1),
    ]
    for i, (x, y, side, n, t1, t2, s, e) in enumerate(notes):
        right = side == 'end'
        tx = 354 if right else x + 40
        nx = 354 if right else x + 14
        anchor = 'end' if right else 'start'
        g = (f'<circle cx="{nx}" cy="{y}" r="13" fill="{BRAND if s >= 0 else "#d2cec5"}"/>'
             f'<text x="{nx}" y="{y + 4.5}" text-anchor="middle" font-size="13" font-weight="700" fill="#fff">{n}</text>'
             f'<text x="{tx - 26 if right else tx}" y="{y + 5}" text-anchor="{anchor}" font-size="22" font-weight="700" fill="{INK}">{t1}</text>'
             f'<text x="{tx - 26 if right else tx}" y="{y + 34}" text-anchor="{anchor}" font-size="16" fill="#4d5057">{t2}</text>')
        if s >= 0:
            b.append(f'<g class="n{i}">{g}</g>')
            css.append(f'.n{i}{{' + anim(f'n{i}', T) + '}' + kf(f'n{i}', [(0, 'opacity:.32' if s > 0 else 'opacity:1'), (max(s - 1, 0), 'opacity:.32' if s > 0 else 'opacity:1'), (s + 1 if s > 0 else 0, 'opacity:1'), (e, 'opacity:1'), (min(e + 2, 100), 'opacity:.32'), (100, 'opacity:.32' if e < 98 else 'opacity:1')]))
        else:
            b.append(f'<g opacity=".55">{g}</g>')
    return svg(W, H, '手机扫码焊接：拍标签，板子图上亮出位置，点焊好了', ''.join(css), ''.join(b))


# ---------------------------------------------------------------- banner
LOGO = (Path(__file__).parents[2] / 'plugins/jlceda/images/src/logo.svg').read_text(encoding='utf-8')
LOGO = LOGO[LOGO.index('>') + 1:LOGO.rindex('</svg>')]


def banner():
    W, H = 1280, 400
    css, b = [], []
    b.append(f'<defs><pattern id="d3" width="18" height="18" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1.1" fill="#000" opacity=".07"/></pattern>'
             f'<clipPath id="bc"><rect width="{W}" height="{H}" rx="24"/></clipPath>'
             f'<filter id="sh" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="18" stdDeviation="18" flood-color="#000" flood-opacity=".22"/></filter></defs>')
    b.append(f'<g clip-path="url(#bc)"><rect width="{W}" height="{H}" fill="{PAPER}"/><rect width="{W}" height="{H}" fill="url(#d3)"/>')

    # 左：logo + 名字 + 标语 + 标签
    b.append(f'<g transform="translate(80 70) scale(.86)">{LOGO}</g>')
    b.append(f'<text x="214" y="132" font-size="66" font-weight="800" fill="{INK}" letter-spacing="-1">BagScan</text>')
    b.append(f'<text x="218" y="172" font-size="24" fill="#4d5057" letter-spacing="8">料袋助手</text>')
    b.append(f'<text x="80" y="250" font-size="34" font-weight="800" fill="{INK}">随手拿一袋料，<tspan fill="{BRAND}">扫一下</tspan>就知道焊在哪</text>')
    x = 80
    for i, t in enumerate(['扫码焊接', '照片找料', '手机也能焊', '全部在本机']):
        w = len(t) * 17 + 44 + (14 if i < 2 else 0)
        b.append(f'<rect x="{x}" y="294" width="{w}" height="40" rx="20" fill="#fff" stroke="#e4e1da"/>')
        tx = x + 22
        if i < 2:
            b.append(f'<circle cx="{x + 22}" cy="314" r="4.5" fill="{BRAND}"/>')
            tx += 14
        b.append(f'<text x="{tx}" y="320" font-size="17" fill="{INK}">{t}</text>')
        x += w + 12

    # 右：屏幕里的板子，亮着这袋要焊的位置
    b.append(f'<g filter="url(#sh)"><rect x="800" y="44" width="420" height="312" rx="22" fill="{INK}"/></g>')
    tg = [(968, 104, 0), (1146, 160, 1), (1118, 236, 0), (1160, 300, 1), (1020, 300, 0)]
    b.append(board(830, 72, 362, 256, tg, 17, scale=1.25))
    for i, (px, py, rr) in enumerate(tg):
        d = -i * .5
        b.append(f'<circle class="bh a" style="animation-delay:{d}s" cx="{px}" cy="{py}" r="13" fill="{BRAND}"/>')
        b.append(pads(px, py, rr, '#fff', w=5, h=6.5, gap=4))
        b.append(f'<circle class="br a" style="animation-delay:{d}s" cx="{px}" cy="{py}" r="12" fill="none" stroke="{BRAND}" stroke-width="2"/>')
    css.append('.bh{animation:bh 2.6s ease-in-out infinite both}' + kf('bh', [(0, 'opacity:.3'), (50, 'opacity:.6'), (100, 'opacity:.3')]))
    css.append('.br{animation:br 2.6s ease-out infinite both}' + kf('br', [(0, 'opacity:.9;transform:scale(1)'), (70, 'opacity:0;transform:scale(2.4)'), (100, 'opacity:0;transform:scale(2.4)')]))
    b.append(f'<rect x="1046" y="62" width="156" height="30" rx="15" fill="{BRAND}"/>'
             f'<text x="1124" y="82" text-anchor="middle" font-size="14" font-weight="700" fill="#fff" class="m">C27 C28 C29 …</text>')

    # 前面一张斜放的料袋标签，正在被扫
    b.append(f'<g transform="rotate(-7 790 230)"><g filter="url(#sh)"><rect x="700" y="128" width="176" height="208" rx="12" fill="#fff"/></g>'
             f'<path d="M700 152h176" stroke="#d2cec5" stroke-dasharray="5 4"/>'
             f'<rect x="714" y="137" width="44" height="7" rx="3.5" fill="#d2cec5"/>'
             + qr(718, 168, 70, 9) +
             f'<rect x="800" y="172" width="58" height="7" rx="3.5" fill="#d9d6ce"/><rect x="800" y="188" width="42" height="7" rx="3.5" fill="#d9d6ce"/><rect x="800" y="204" width="50" height="7" rx="3.5" fill="#d9d6ce"/>'
             f'<text x="718" y="270" font-size="13" font-weight="700" fill="{INK}" class="m">C2906982</text>'
             f'<text x="718" y="290" font-size="12" fill="{MUTED}">100nF ±10% 50V</text>'
             f'<text x="718" y="308" font-size="12" fill="{MUTED}">0402 · 数量 100</text>')
    c = []
    for (x0, y0, dx, dy) in [(711, 161, 1, 1), (795, 161, -1, 1), (711, 245, 1, -1), (795, 245, -1, -1)]:
        c.append(f'<path d="M{x0} {y0 + 12 * dy}V{y0}H{x0 + 12 * dx}" fill="none" stroke="{BRAND}" stroke-width="3.5" stroke-linecap="round"/>')
    b.append(''.join(c))
    b.append(f'<rect class="bs" x="714" y="164" width="78" height="3" rx="1.5" fill="{BRAND}"/></g>')
    css.append('.bs{animation:bs 2.6s ease-in-out infinite both}' + kf('bs', [(0, 'transform:translateY(0);opacity:.2'), (10, 'opacity:1'), (50, 'transform:translateY(76px)'), (90, 'opacity:1'), (100, 'transform:translateY(0);opacity:.2')]))
    b.append('</g>')
    return svg(W, H, 'BagScan 料袋助手：随手拿一袋料，扫一下就知道焊在哪', ''.join(css), ''.join(b))


(OUT / 'hero.svg').write_text(hero(), encoding='utf-8')
(OUT / 'phone.svg').write_text(phone(), encoding='utf-8')
(OUT / 'banner.svg').write_text(banner(), encoding='utf-8')
print('ok', (OUT / 'banner.svg').stat().st_size, (OUT / 'hero.svg').stat().st_size, (OUT / 'phone.svg').stat().st_size)
