"""Save the lakes that are too big for an OpenStreetMap extract to hold whole, cut to the map's box.

usage: python3 tools/fetch_lakes.py toronto-map 2026-12-16.0 tools/sources/toronto-lakes.geojson

An extract drops a lake whose shore runs off its edge. Overture Maps publishes the same OpenStreetMap lakes in one piece each.
"""
import json
import os
import sys

import pyarrow.compute as pc
import pyarrow.dataset as ds
import pyarrow.fs as fs
import shapely

from region import region

west, south, east, north = region(sys.argv[1])["bbox"]
s3 = fs.S3FileSystem(anonymous=True, region="us-west-2", proxy_options=os.environ.get("HTTPS_PROXY"))
data = ds.dataset(f"overturemaps-us-west-2/release/{sys.argv[2]}/theme=base/type=water/", filesystem=s3)
x0, x1, y0, y1 = (pc.field("bbox", k) for k in ("xmin", "xmax", "ymin", "ymax"))
off = (x0 < west) | (x1 > east) | (y0 < south) | (y1 > north)
rows = data.to_table(filter=(x0 < east) & (x1 > west) & (y0 < north) & (y1 > south) & off, columns=["names", "geometry"]).to_pylist()
features = []
for row in rows:
    shape = shapely.from_wkb(row["geometry"])
    name = (row["names"] or {}).get("primary")
    if shape.geom_type not in ("Polygon", "MultiPolygon") or shape.area < 0.001:
        continue
    shape = shapely.make_valid(shape).intersection(shapely.box(west - 0.01, south - 0.01, east + 0.01, north + 0.01)).simplify(0.00001)
    print(name, round(shape.area, 3))
    features.append({"type": "Feature", "properties": {"name": name}, "geometry": shapely.geometry.mapping(shapely.set_precision(shape, 1e-6))})
json.dump({"type": "FeatureCollection", "features": features}, open(sys.argv[3], "w"), separators=(",", ":"))
