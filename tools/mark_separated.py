"""Mark the separated bike lanes that OpenStreetMap draws as paths of their own.

    python3 tools/mark_separated.py REGION extract.osm.pbf

Run it after build_region.py. It sets one bit in data/REGION.graph.gz and changes nothing else, so rides stay the same and
only what they are called does. A path counts when it is for bikes and not shared with people walking, and follows a street.
"""
import gzip
import json
import math
import sys

import numpy as np
import osmium
from scipy.spatial import cKDTree

SEPARATED = 1024
STEP, SAME, STREET, SHARE = 6, 3, 16, 0.6  # metres between samples, to the same line, to the middle of the street; share needed


def bikes_only(tags):
    kind = tags.get("highway")
    if kind == "cycleway" and tags.get("foot", "no") == "no":
        return True
    return kind in ("cycleway", "path") and tags.get("segregated") == "yes" and (
        kind == "cycleway" or tags.get("bicycle") in ("designated", "official"))


def samples(points):
    """Points every few metres along a line in metres, each with the direction there."""
    out = []
    for (x, y), (u, v) in zip(points, points[1:]):
        long = math.hypot(u - x, v - y)
        if long:
            n = max(1, round(long / STEP))
            out += [(x + (u - x) * (i + 0.5) / n, y + (v - y) * (i + 0.5) / n, (u - x) / long, (v - y) / long) for i in range(n)]
    return out


class Near:
    def __init__(self, rows):
        self.rows = np.array(rows)
        self.tree = cKDTree(self.rows[:, :2])

    def share(self, line, reach):
        """How much of a line has one of these beside it, going the same way."""
        line = np.array(line)
        hits = 0
        for row, close in zip(line, self.tree.query_ball_point(line[:, :2], reach)):
            hits += bool(close) and bool((abs(self.rows[close][:, 2:] @ row[2:]) > 0.9).any())
        return hits / len(line)


if __name__ == "__main__":
    region, pbf = sys.argv[1:3]
    path = f"data/{region}.graph.gz"
    raw = bytearray(gzip.open(path).read())
    size = int.from_bytes(raw[:4], "little")
    head = json.loads(raw[4:4 + size])
    at, g = 4 + size, {}
    for key, kind, length in head["blocks"]:
        g[key] = np.frombuffer(raw, "<" + kind, length, at)
        at += -(-g[key].nbytes // 4) * 4
    kx, ky = 111320 * math.cos(math.radians(head["center"][1])), 110574

    def line(e):
        first = np.array([[g["lon"][g["a"][e]], g["lat"][g["a"][e]]]], dtype=np.int64)
        steps = g["geom"][g["geomAt"][e]:g["geomAt"][e + 1]].reshape(-1, 2).astype(np.int64)
        return (np.vstack([first, first + np.cumsum(steps, 0)]) / 1e5 * [kx, ky]).tolist()

    lanes = []

    class Reader(osmium.SimpleHandler):
        def way(self, w):
            if bikes_only(w.tags):
                lanes.extend(samples([(n.lon * kx, n.lat * ky) for n in w.nodes if n.location.valid()]))

    Reader().apply_file(pbf, locations=True)
    way, calm = g["way"], g["calm"]
    away = ((calm & 3) == 0) & ((calm >> 4 & 3) != 2)  # as isPath() in js/graph.js
    way &= ~np.uint16(SEPARATED)
    streets = Near([s for e in np.flatnonzero(~away & (way & 16 == 0)) for s in samples(line(e))])
    lanes, metres, count = Near(lanes), 0, 0
    for e in np.flatnonzero(away & (way & 4 == 0)):
        s = samples(line(e))
        if s and lanes.share(s, SAME) >= SHARE and streets.share(s, STREET) >= SHARE:
            way[e] |= SEPARATED
            metres += g["len"][e] / 10
            count += 1
    with open(path, "wb") as f:
        f.write(gzip.compress(bytes(raw), 9, mtime=0))
    print(f"{region}: {count} stretches, {metres / 1000:.1f} km marked as separated lanes")
