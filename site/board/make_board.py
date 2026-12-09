"""把一块 KiCad 板子转成网站“试一试”用的板图数据（site/board/board.js）。

示例板：Easyduino RP2040，作者 Hanqaqa，CERN-OHL-P-2.0
  https://github.com/Hanqaqa/Easyduino/tree/master/Raspberry%20Pi%20Pico%202040
用法：
  python site/board/make_board.py <Easyduino_RP2040.kicad_pcb> <BOM.csv>
只取顶层：板框、铜皮、走线、过孔、焊盘、丝印、器件本体框；坐标转成横放（USB 在左），单位 mm。
"""
import csv
import json
import math
import re
import sys
from pathlib import Path

PCB, BOM = Path(sys.argv[1]), Path(sys.argv[2])
OUT = Path(__file__).with_name('board.js')


# ---------- S 表达式 ----------
def parse(text):
    tok = re.compile(r'\(|\)|"(?:\\.|[^"\\])*"|[^\s()"]+')
    stack, cur = [], []
    for m in tok.finditer(text):
        t = m.group(0)
        if t == '(':
            stack.append(cur)
            cur = []
        elif t == ')':
            done = cur
            cur = stack.pop()
            cur.append(done)
        elif t.startswith('"'):
            cur.append(t[1:-1].replace(r'\n', '\n').replace(r'\"', '"'))
        else:
            cur.append(t)
    return cur[0]


def kids(node, name):
    return [n for n in node if isinstance(n, list) and n and n[0] == name]


def kid(node, name):
    k = kids(node, name)
    return k[0] if k else None


def nums(node):
    return [float(v) for v in node[1:] if isinstance(v, str) and re.fullmatch(r'-?[\d.]+', v)]


def layer_of(node):
    l = kid(node, 'layer')
    return l[1] if l else None


root = parse(PCB.read_text(encoding='utf8'))

# ---------- 坐标：板子横放 ----------
edge = []
for n in root:
    if isinstance(n, list) and n[0] in ('gr_line', 'gr_arc') and layer_of(n) == 'Edge.Cuts':
        for k in ('start', 'mid', 'end'):
            if kid(n, k):
                edge.append(nums(kid(n, k)))
xmin = min(p[0] for p in edge); xmax = max(p[0] for p in edge)
ymin = min(p[1] for p in edge); ymax = max(p[1] for p in edge)
W, H = ymax - ymin, xmax - xmin  # 横放后的宽高


def T(x, y):
    """原坐标 → 横放：原来的上方（USB 那头）到左边"""
    return (round(y - ymin, 3), round(xmax - x, 3))


def rot(px, py, deg):
    a = math.radians(deg)
    return (px * math.cos(a) + py * math.sin(a), -px * math.sin(a) + py * math.cos(a))


def f(v):
    return f'{v:.2f}'.rstrip('0').rstrip('.')


# ---------- 板框 ----------
r = 1.0
outline = f'M{f(r)} 0H{f(W - r)}A{r} {r} 0 0 1 {f(W)} {f(r)}V{f(H - r)}A{r} {r} 0 0 1 {f(W - r)} {f(H)}H{f(r)}A{r} {r} 0 0 1 0 {f(H - r)}V{f(r)}A{r} {r} 0 0 1 {f(r)} 0Z'

# ---------- 铜皮 ----------
pour = []
for z in kids(root, 'zone'):
    for fp in kids(z, 'filled_polygon'):
        if layer_of(fp) != 'F.Cu':
            continue
        pts = [T(*nums(p)) for p in kid(fp, 'pts') if isinstance(p, list) and p[0] == 'xy']
        pour.append('M' + 'L'.join(f'{f(x)} {f(y)}' for x, y in pts) + 'Z')

# ---------- 走线、过孔 ----------
traces = []
for s in kids(root, 'segment'):
    if layer_of(s) != 'F.Cu':
        continue
    (x1, y1), (x2, y2) = T(*nums(kid(s, 'start'))), T(*nums(kid(s, 'end')))
    traces.append(f'M{f(x1)} {f(y1)}L{f(x2)} {f(y2)}|{nums(kid(s, "width"))[0]}')
for a in kids(root, 'arc'):
    if layer_of(a) != 'F.Cu':
        continue
    (x1, y1), (xm, ym), (x2, y2) = (T(*nums(kid(a, k))) for k in ('start', 'mid', 'end'))
    traces.append(f'M{f(x1)} {f(y1)}Q{f(2 * xm - (x1 + x2) / 2)} {f(2 * ym - (y1 + y2) / 2)} {f(x2)} {f(y2)}|{nums(kid(a, "width"))[0]}')
vias = []
for v in kids(root, 'via'):
    x, y = T(*nums(kid(v, 'at'))[:2])
    vias.append([x, y, nums(kid(v, 'size'))[0], nums(kid(v, 'drill'))[0]])

# ---------- 丝印（板上的线和文字） ----------
silk = []
texts = []


def silk_lines(items, place):
    for n in items:
        if not (isinstance(n, list) and layer_of(n) == 'F.SilkS'):
            continue
        if n[0] in ('gr_line', 'fp_line'):
            (x1, y1), (x2, y2) = place(*nums(kid(n, 'start'))), place(*nums(kid(n, 'end')))
            silk.append(f'M{f(x1)} {f(y1)}L{f(x2)} {f(y2)}')
        elif n[0] in ('gr_rect', 'fp_rect'):
            (ax, ay), (bx, by) = nums(kid(n, 'start')), nums(kid(n, 'end'))
            pts = [place(ax, ay), place(bx, ay), place(bx, by), place(ax, by)]
            silk.append('M' + 'L'.join(f'{f(x)} {f(y)}' for x, y in pts) + 'Z')
        elif n[0] in ('gr_arc', 'fp_arc'):
            (x1, y1), (xm, ym), (x2, y2) = (place(*nums(kid(n, k))) for k in ('start', 'mid', 'end'))
            silk.append(f'M{f(x1)} {f(y1)}Q{f(2 * xm - (x1 + x2) / 2)} {f(2 * ym - (y1 + y2) / 2)} {f(x2)} {f(y2)}')
        elif n[0] in ('gr_circle', 'fp_circle'):
            (cx, cy), (ex, ey) = place(*nums(kid(n, 'center'))), place(*nums(kid(n, 'end')))
            rr = math.hypot(ex - cx, ey - cy)
            silk.append(f'M{f(cx - rr)} {f(cy)}a{f(rr)} {f(rr)} 0 1 0 {f(2 * rr)} 0a{f(rr)} {f(rr)} 0 1 0 {f(-2 * rr)} 0')


silk_lines(root, T)
for t in kids(root, 'gr_text'):
    if layer_of(t) != 'F.SilkS':
        continue
    at = nums(kid(t, 'at'))
    x, y = T(at[0], at[1])
    ang = (at[2] if len(at) > 2 else 0) + 90
    eff = kid(t, 'effects')
    size = nums(kid(kid(eff, 'font'), 'size'))[1]
    just = kid(eff, 'justify')
    anchor = 'start' if just and 'left' in just else 'end' if just and 'right' in just else 'middle'
    for i, line in enumerate(t[1].strip().split('\n')):
        texts.append([x, y, size, round(ang % 360), anchor, line.strip(), i])

# ---------- 器件 ----------
bom = {}
with BOM.open(encoding='utf8') as fh:
    for row in csv.DictReader(fh):
        bom[row['Reference']] = (row['Value'], row['LCSC'])

parts = []
for fp in kids(root, 'footprint'):
    bottom = layer_of(fp) != 'F.Cu'  # 背面器件只留穿孔焊盘（排针）
    at = nums(kid(fp, 'at'))
    fx, fy, fa = at[0], at[1], at[2] if len(at) > 2 else 0
    ref = next(p[2] for p in kids(fp, 'property') if p[1] == 'Reference')

    def place(px, py, fx=fx, fy=fy, fa=fa):
        dx, dy = rot(px, py, fa)
        return T(fx + dx, fy + dy)

    if not bottom:
        silk_lines(fp, place)
    pads = []
    for p in kids(fp, 'pad'):
        layers = kid(p, 'layers') or []
        if '*.Cu' not in layers and ('F.Cu' not in layers or bottom):
            continue
        pat = nums(kid(p, 'at'))
        cx, cy = place(pat[0], pat[1])
        sw, sh = nums(kid(p, 'size'))
        shape = p[3]
        drill = kid(p, 'drill')
        d = nums(drill)[0] if drill and nums(drill) else 0
        pa = (pat[2] if len(pat) > 2 else 0) + 90
        rr = nums(kid(p, 'roundrect_rratio'))[0] if kid(p, 'roundrect_rratio') else 0
        if shape == 'circle':
            rr = 0.5
        elif shape == 'oval':
            rr = 0.5
        pads.append([cx, cy, sw, sh, round(pa % 360), rr, d])
    # 器件本体：F.Fab 上图形的外框
    fab = []
    for n in fp:
        if isinstance(n, list) and layer_of(n) == 'F.Fab' and n[0] in ('fp_line', 'fp_rect', 'fp_poly'):
            for k in ('start', 'end'):
                if kid(n, k):
                    fab.append(nums(kid(n, k)))
            if kid(n, 'pts'):
                fab += [nums(q) for q in kid(n, 'pts')[1:]]
    body = None
    if fab and not bottom:
        bx0 = min(q[0] for q in fab); bx1 = max(q[0] for q in fab)
        by0 = min(q[1] for q in fab); by1 = max(q[1] for q in fab)
        cx, cy = place((bx0 + bx1) / 2, (by0 + by1) / 2)
        body = [cx, cy, round(bx1 - bx0, 3), round(by1 - by0, 3), round((fa + 90) % 360)]
    if not pads:
        continue
    x, y = T(fx, fy)
    value, lcsc = bom.get(ref, ('', ''))
    if bottom:
        lcsc = ''
    parts.append({'ref': ref, 'x': x, 'y': y, 'lcsc': lcsc if lcsc not in ('', '-') else '', 'value': value,
                  'fp': fp[1].split(':')[-1], 'pads': pads, 'body': body})

data = {
    'source': 'Easyduino RP2040 by Hanqaqa, CERN-OHL-P-2.0, https://github.com/Hanqaqa/Easyduino',
    'w': round(W, 3), 'h': round(H, 3), 'outline': outline, 'pour': pour, 'traces': traces,
    'vias': vias, 'silk': silk, 'texts': texts, 'parts': parts,
}
OUT.write_text('// 由 make_board.py 生成，不要手改。\n// ' + data['source'] + '\nwindow.BOARD = '
               + json.dumps(data, ensure_ascii=False, separators=(',', ':')) + ';\n', encoding='utf8')
print(f'{OUT}  {OUT.stat().st_size // 1024} KB  板 {W}×{H} mm  器件 {len(parts)}  走线 {len(traces)}  铜皮 {len(pour)} 块')
