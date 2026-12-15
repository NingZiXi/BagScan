"""glb2obj 自检（不需要 KiCad）：手拼一个最小的 GLB，核对坐标换算、节点变换、材质和镜像时的绕向。
用法：python plugins/kicad/test_glb2obj.py
"""

import json
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from glb2obj import glb_to_obj  # noqa: E402


def make_glb(node: dict, color=(1.0, 0.0, 0.0, 1.0)) -> bytes:
    # 一个三角形，单位米，glTF 坐标（Y 朝上）
    pos = struct.pack("<9f", 0, 0, 0, 0.001, 0, 0, 0, 0, -0.001)
    idx = struct.pack("<3H", 0, 1, 2) + b"\0\0"
    binv = pos + idx
    gltf = {
        "asset": {"version": "2.0"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [dict(node, mesh=0)],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0}, "indices": 1, "material": 0}]}],
        "materials": [{"pbrMetallicRoughness": {"baseColorFactor": list(color)}}],
        "buffers": [{"byteLength": len(binv)}],
        "bufferViews": [{"buffer": 0, "byteOffset": 0, "byteLength": 36}, {"buffer": 0, "byteOffset": 36, "byteLength": 6}],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": 3, "type": "VEC3"},
            {"bufferView": 1, "componentType": 5123, "count": 3, "type": "SCALAR"},
        ],
    }
    j = json.dumps(gltf).encode()
    j += b" " * (-len(j) % 4)
    body = struct.pack("<I4s", len(j), b"JSON") + j + struct.pack("<I4s", len(binv), b"BIN\x00") + binv
    return struct.pack("<4sII", b"glTF", 2, 12 + len(body)) + body


def verts(obj: str):
    return [tuple(float(x) for x in l.split()[1:]) for l in obj.splitlines() if l.startswith("v ")]


def faces(obj: str):
    return [l for l in obj.splitlines() if l.startswith("f ")]


def main() -> int:
    # 平移：glTF (0.010, 0.002, -0.020) 米 → KiCad 3D (10, 20, 2) 毫米（x, -z, y）
    obj, mtl = glb_to_obj(make_glb({"translation": [0.010, 0.002, -0.020]}))
    v = verts(obj)
    assert v[0] == (10.0, 20.0, 2.0), v
    assert v[1] == (11.0, 20.0, 2.0), v  # glTF +x → +x
    assert v[2] == (10.0, 21.0, 2.0), v  # glTF -z → +y
    assert faces(obj) == ["f 1 2 3"], faces(obj)
    assert "Kd 1.0000 0.0000 0.0000" in mtl, mtl

    # 镜像（scale x = -1）：三角形绕向要反过来
    obj, _ = glb_to_obj(make_glb({"scale": [-1, 1, 1]}))
    assert faces(obj) == ["f 1 3 2"], faces(obj)

    # 线性颜色 0.2140 → sRGB 约 0.5
    _, mtl = glb_to_obj(make_glb({}, (0.2140, 0.2140, 0.2140, 1)))
    assert "Kd 0.5000" in mtl or "Kd 0.4999" in mtl, mtl
    print("glb2obj ok")
    return 0


if __name__ == "__main__":
    sys.exit(main())
