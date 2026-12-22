#!/usr/bin/env python3
"""Writes "Sample Pack Studio.amxd" (Max for Live audio effect) next to this script.

The .amxd layout matches Live 12's own "Max Audio Effect.amxd":
  b"ampf" + u32(4) + b"aaaa" + b"meta" + u32(4) + u32(0) + b"ptch" + u32(len) + patcher JSON + NUL
The device is unfrozen: it loads the .js and .html files from this same folder.
"""
import json
import os
import struct

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "Sample Pack Studio.amxd")
WIDTH = 720.0


def box(i, cls, text, rect, ins, outs, **extra):
    b = {"id": f"obj-{i}", "maxclass": cls, "numinlets": ins, "numoutlets": outs,
         "patching_rect": rect}
    if text is not None:
        b["text"] = text
    b.update(extra)
    return {"box": b}


boxes = [
    box(1, "newobj", "plugin~", [20, 20, 60, 22], 2, 2, outlettype=["signal", "signal"]),
    box(2, "newobj", "plugout~", [20, 320, 60, 22], 2, 0),  # left unconnected: the device outputs silence
    box(3, "newobj", "sfrecord~ 2 @bitdepth 24", [20, 260, 160, 22], 2, 1, outlettype=["signal"]),
    box(4, "newobj", "js sample-pack-device-live-v1.0.js", [220, 200, 220, 22], 1, 3, outlettype=["", "", ""]),
    box(5, "newobj", "node.script sample-pack-device-engine-v1.0.js @autostart 1", [460, 260, 340, 22], 1, 2,
        outlettype=["", ""]),
    # Live shows a bit less than devicewidth, so the web view is kept inside it with a margin.
    box(6, "jweb", None, [220, 20, WIDTH - 60, 160], 1, 1, outlettype=[""],
        presentation=1, presentation_rect=[0, 0, WIDTH - 60, 160], rendermode=1),
    box(7, "newobj", "live.thisdevice", [460, 200, 100, 22], 1, 3, outlettype=["bang", "int", "int"]),
]
lines = [((1, 0), (3, 0)), ((1, 1), (3, 1)),      # track audio -> recorder
         ((4, 2), (3, 0)),                         # js -> recorder (open / 1 / 0)
         ((6, 0), (4, 0)), ((4, 0), (6, 0)),       # UI <-> js
         ((4, 1), (5, 0)), ((5, 0), (4, 0)),       # js <-> node engine
         ((7, 0), (4, 0))]                         # Live API ready -> js
patcher = {"patcher": {
    "fileversion": 1,
    "appversion": {"major": 8, "minor": 6, "revision": 0, "architecture": "x64", "modernui": 1},
    "classnamespace": "box",
    "rect": [100.0, 100.0, 1000.0, 400.0],
    "openrect": [0.0, 0.0, WIDTH, 169.0],
    "openinpresentation": 1,
    "devicewidth": WIDTH,
    "description": "Turns this Live Set into a sample pack. Holistic Music Academy.",
    "boxes": boxes,
    "lines": [{"patchline": {"source": [f"obj-{a}", ao], "destination": [f"obj-{b}", bi]}}
              for (a, ao), (b, bi) in lines],
    "dependency_cache": [],
    "autosave": 0,
}}

body = json.dumps(patcher, indent=1).encode("utf-8") + b"\x00"
with open(OUT, "wb") as f:
    f.write(b"ampf" + struct.pack("<I", 4) + b"aaaa" + b"meta" + struct.pack("<II", 4, 0)
            + b"ptch" + struct.pack("<I", len(body)) + body)

# Self-check: the header parses back and the JSON is intact.
with open(OUT, "rb") as f:
    raw = f.read()
assert raw[:4] == b"ampf" and raw[8:12] == b"aaaa" and raw[24:28] == b"ptch"
n = struct.unpack("<I", raw[28:32])[0]
assert len(json.loads(raw[32:32 + n - 1]).get("patcher", {}).get("boxes")) == len(boxes)
print("Wrote", OUT)
