"""Checkpoint gate prop: the editable source of assets/gate.gltf (glTF 2.0, embedded buffer).

Run by `kit build`/`kit new` as `python3 -I art/make_gate.py GAME_DIR`; stdlib only, deterministic.
Units are metres, +Y up. The gate spans X (inner opening = ROAD_WIDTH) and is driven through
along Z; its base sits on y = 0. Node names (PillarL, PillarR, Banner, LampL, LampR) and the
material names are what the game looks up, so keep them when editing.
"""
import base64
import json
import struct
import sys
from pathlib import Path

ROAD_WIDTH = 12.0     # must match course.json "width"
PILLAR = 0.7          # pillar cross-section
HEIGHT = 4.6          # pillar height
BANNER_H = 1.1
DEPTH = 0.5

MATERIALS = [
    ("GatePillar", [0.16, 0.18, 0.22, 1.0], 0.3, 0.55, None),
    ("GateBanner", [0.95, 0.95, 0.92, 1.0], 0.0, 0.6, None),
    ("GateLamp", [1.0, 0.75, 0.3, 1.0], 0.0, 0.4, [1.0, 0.62, 0.18]),
]


def box(sx: float, sy: float, sz: float):
    """24 vertices (flat normals) and 36 indices for an axis-aligned box centred on the origin."""
    hx, hy, hz = sx / 2, sy / 2, sz / 2
    faces = [
        ((1, 0, 0), [(hx, -hy, hz), (hx, -hy, -hz), (hx, hy, -hz), (hx, hy, hz)]),
        ((-1, 0, 0), [(-hx, -hy, -hz), (-hx, -hy, hz), (-hx, hy, hz), (-hx, hy, -hz)]),
        ((0, 1, 0), [(-hx, hy, hz), (hx, hy, hz), (hx, hy, -hz), (-hx, hy, -hz)]),
        ((0, -1, 0), [(-hx, -hy, -hz), (hx, -hy, -hz), (hx, -hy, hz), (-hx, -hy, hz)]),
        ((0, 0, 1), [(-hx, -hy, hz), (hx, -hy, hz), (hx, hy, hz), (-hx, hy, hz)]),
        ((0, 0, -1), [(hx, -hy, -hz), (-hx, -hy, -hz), (-hx, hy, -hz), (hx, hy, -hz)]),
    ]
    pos, nrm, idx = [], [], []
    for n, quad in faces:
        base = len(pos)
        pos += quad
        nrm += [n] * 4
        idx += [base, base + 1, base + 2, base, base + 2, base + 3]
    return pos, nrm, idx


def main() -> None:
    game = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parent.parent
    meshes_src = {
        "Pillar": (box(PILLAR, HEIGHT, PILLAR), 0),
        "Banner": (box(ROAD_WIDTH + 2 * PILLAR + 0.6, BANNER_H, DEPTH), 1),
        "Lamp": (box(0.5, 0.5, 0.5), 2),
    }
    x = ROAD_WIDTH / 2 + PILLAR / 2
    nodes_src = [
        ("PillarL", "Pillar", (-x, HEIGHT / 2, 0)),
        ("PillarR", "Pillar", (x, HEIGHT / 2, 0)),
        ("Banner", "Banner", (0, HEIGHT - BANNER_H / 2 + 0.25, 0)),
        ("LampL", "Lamp", (-x, HEIGHT + 0.5, 0)),
        ("LampR", "Lamp", (x, HEIGHT + 0.5, 0)),
    ]
    blob = bytearray()
    views, accessors, meshes = [], [], []
    mesh_index = {}
    for name, ((pos, nrm, idx), mat) in meshes_src.items():
        def add_view(data: bytes, target: int) -> int:
            while len(blob) % 4:
                blob.append(0)
            views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": len(data), "target": target})
            blob.extend(data)
            return len(views) - 1

        pv = add_view(b"".join(struct.pack("<3f", *p) for p in pos), 34962)
        nv = add_view(b"".join(struct.pack("<3f", *n) for n in nrm), 34962)
        iv = add_view(b"".join(struct.pack("<H", i) for i in idx), 34963)
        mins = [min(p[k] for p in pos) for k in range(3)]
        maxs = [max(p[k] for p in pos) for k in range(3)]
        accessors.append({"bufferView": pv, "componentType": 5126, "count": len(pos), "type": "VEC3", "min": mins, "max": maxs})
        accessors.append({"bufferView": nv, "componentType": 5126, "count": len(nrm), "type": "VEC3"})
        accessors.append({"bufferView": iv, "componentType": 5123, "count": len(idx), "type": "SCALAR"})
        a = len(accessors) - 3
        meshes.append({"name": name, "primitives": [{"attributes": {"POSITION": a, "NORMAL": a + 1}, "indices": a + 2, "material": mat}]})
        mesh_index[name] = len(meshes) - 1
    nodes = [{"name": n, "mesh": mesh_index[m], "translation": [round(v, 4) for v in t]} for n, m, t in nodes_src]
    nodes.append({"name": "Gate", "children": list(range(len(nodes_src)))})
    materials = []
    for name, color, metal, rough, emissive in MATERIALS:
        m = {"name": name, "pbrMetallicRoughness": {"baseColorFactor": color, "metallicFactor": metal, "roughnessFactor": rough}}
        if emissive:
            m["emissiveFactor"] = emissive
        materials.append(m)
    gltf = {
        "asset": {"version": "2.0", "generator": "gametime racer-3d art/make_gate.py"},
        "scene": 0,
        "scenes": [{"name": "Gate", "nodes": [len(nodes) - 1]}],
        "nodes": nodes,
        "meshes": meshes,
        "materials": materials,
        "accessors": accessors,
        "bufferViews": views,
        "buffers": [{"byteLength": len(blob), "uri": "data:application/octet-stream;base64," + base64.b64encode(bytes(blob)).decode()}],
    }
    out = game / "assets" / "gate.gltf"
    out.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(gltf, indent=1) + "\n"
    if not out.exists() or out.read_text() != text:
        out.write_text(text)
        print(f"wrote {out} ({len(blob)} buffer bytes)")
    else:
        print(f"{out} up to date")


if __name__ == "__main__":
    main()
