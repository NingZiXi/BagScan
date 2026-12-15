"""把 kicad-cli 导出的 GLB（二进制 glTF）转成 OBJ + MTL，给 BagScan 页面的 3D 板图用。

页面原来只认嘉立创导出的 OBJ（app/src/lib/board3d.ts）：单位 mm，X 向右、Y 向上、Z 朝顶面外，
坐标和 Gerber 一致。kicad-cli 导出时用 --user-origin 0x0mm，原点和 Gerber 相同；glTF 规定 Y 朝上，
KiCad 的 Z（朝顶面外）在 glTF 里是 Y、Y 是 -Z，单位是米。这里换回来。

只用标准库，不依赖 numpy / pygltflib（插件的虚拟环境里只装了 kicad-python）。
"""

from __future__ import annotations

import json
import math
import struct

# glTF 常量
_COMPONENTS = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}
_FORMATS = {5120: "b", 5121: "B", 5122: "h", 5123: "H", 5125: "I", 5126: "f"}
_IDENTITY = [1.0, 0, 0, 0, 0, 1.0, 0, 0, 0, 0, 1.0, 0, 0, 0, 0, 1.0]


def _mat_mul(a: list[float], b: list[float]) -> list[float]:
    """列主序 4x4 相乘 a·b"""
    out = [0.0] * 16
    for c in range(4):
        for r in range(4):
            out[c * 4 + r] = sum(a[k * 4 + r] * b[c * 4 + k] for k in range(4))
    return out


def _node_matrix(n: dict) -> list[float]:
    if "matrix" in n:
        return list(n["matrix"])
    tx, ty, tz = n.get("translation", [0, 0, 0])
    qx, qy, qz, qw = n.get("rotation", [0, 0, 0, 1])
    sx, sy, sz = n.get("scale", [1, 1, 1])
    # R·S，列主序
    r = [
        1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy + qz * qw), 2 * (qx * qz - qy * qw), 0,
        2 * (qx * qy - qz * qw), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz + qx * qw), 0,
        2 * (qx * qz + qy * qw), 2 * (qy * qz - qx * qw), 1 - 2 * (qx * qx + qy * qy), 0,
        tx, ty, tz, 1,
    ]  # fmt: skip
    for i in range(3):
        r[i] *= sx
        r[4 + i] *= sy
        r[8 + i] *= sz
    return r


def _read(gltf: dict, binv: bytes, idx: int) -> list:
    acc = gltf["accessors"][idx]
    view = gltf["bufferViews"][acc["bufferView"]]
    n = _COMPONENTS[acc["type"]]
    fmt = _FORMATS[acc["componentType"]]
    size = struct.calcsize(fmt)
    start = view.get("byteOffset", 0) + acc.get("byteOffset", 0)
    stride = view.get("byteStride") or size * n
    count = acc["count"]
    if stride == size * n:
        flat = struct.unpack_from(f"<{count * n}{fmt}", binv, start)
        return [flat[i * n : i * n + n] for i in range(count)] if n > 1 else list(flat)
    out = []
    for i in range(count):
        v = struct.unpack_from(f"<{n}{fmt}", binv, start + i * stride)
        out.append(v if n > 1 else v[0])
    return out


def glb_to_obj(glb: bytes) -> tuple[str, str]:
    """返回 (obj 文本, mtl 文本)"""
    magic, _ver, _len = struct.unpack_from("<4sII", glb, 0)
    if magic != b"glTF":
        raise ValueError("不是 GLB 文件")
    off = 12
    gltf: dict = {}
    binv = b""
    while off < len(glb):
        clen, ctype = struct.unpack_from("<I4s", glb, off)
        chunk = glb[off + 8 : off + 8 + clen]
        if ctype == b"JSON":
            gltf = json.loads(chunk.decode("utf-8"))
        elif ctype == b"BIN\x00":
            binv = chunk
        off += 8 + clen

    # 材质：baseColorFactor → MTL 的 Kd（linear 0–1，和嘉立创导出的一样直接当颜色用）
    mats = gltf.get("materials", [])
    mtl_lines = []
    for i, m in enumerate(mats):
        c = m.get("pbrMetallicRoughness", {}).get("baseColorFactor", [0.7, 0.7, 0.7, 1])
        # glTF 里是线性颜色，换回 sRGB 再给页面（页面按 sRGB 显示）
        srgb = [(1.055 * (x ** (1 / 2.4)) - 0.055) if x > 0.0031308 else 12.92 * x for x in c[:3]]
        mtl_lines.append(f"newmtl m{i}\nKd {srgb[0]:.4f} {srgb[1]:.4f} {srgb[2]:.4f}\n")
    mtl_lines.append("newmtl m_default\nKd 0.7 0.7 0.7\n")

    obj: list[str] = ["mtllib model.mtl\n"]
    nverts = 0

    def emit(mesh_idx: int, world: list[float]) -> None:
        nonlocal nverts
        mesh = gltf["meshes"][mesh_idx]
        for prim in mesh.get("primitives", []):
            if prim.get("mode", 4) != 4:  # 只要三角形
                continue
            pos = _read(gltf, binv, prim["attributes"]["POSITION"])
            ind = _read(gltf, binv, prim["indices"]) if "indices" in prim else list(range(len(pos)))
            mat = prim.get("material")
            obj.append(f"usemtl {'m%d' % mat if mat is not None else 'm_default'}\n")
            m = world
            for x, y, z in pos:
                wx = m[0] * x + m[4] * y + m[8] * z + m[12]
                wy = m[1] * x + m[5] * y + m[9] * z + m[13]
                wz = m[2] * x + m[6] * y + m[10] * z + m[14]
                # glTF（米，Y 朝上）→ KiCad 3D（毫米，Z 朝顶面外，Y 向上）
                obj.append(f"v {wx * 1000:.4f} {-wz * 1000:.4f} {wy * 1000:.4f}\n")
            # 有镜像（行列式 < 0）时三角形绕向要反过来，页面算法线才朝外
            det = (
                m[0] * (m[5] * m[10] - m[9] * m[6])
                - m[4] * (m[1] * m[10] - m[9] * m[2])
                + m[8] * (m[1] * m[6] - m[5] * m[2])
            )
            flip = det < 0
            base = nverts + 1
            for t in range(0, len(ind) - 2, 3):
                a, b, c = ind[t] + base, ind[t + 1] + base, ind[t + 2] + base
                obj.append(f"f {a} {c} {b}\n" if flip else f"f {a} {b} {c}\n")
            nverts += len(pos)

    def walk(ni: int, parent: list[float]) -> None:
        n = gltf["nodes"][ni]
        world = _mat_mul(parent, _node_matrix(n))
        if "mesh" in n:
            emit(n["mesh"], world)
        for c in n.get("children", []):
            walk(c, world)

    scene = gltf.get("scenes", [{}])[gltf.get("scene", 0)]
    for ni in scene.get("nodes", []):
        walk(ni, _IDENTITY)
    if nverts == 0:
        raise ValueError("3D 模型是空的")
    return "".join(obj), "".join(mtl_lines)


if __name__ == "__main__":
    import sys

    data = open(sys.argv[1], "rb").read()
    o, m = glb_to_obj(data)
    xs, ys, zs = [], [], []
    for line in o.splitlines():
        if line.startswith("v "):
            _, x, y, z = line.split()
            xs.append(float(x))
            ys.append(float(y))
            zs.append(float(z))
    print("verts", len(xs), "x", min(xs), max(xs), "y", min(ys), max(ys), "z", min(zs), max(zs))
    print("materials", m.count("newmtl"), "faces", o.count("\nf "))
    _ = math
