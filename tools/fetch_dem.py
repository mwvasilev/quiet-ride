"""Save bare-ground heights for a region at 4 m, from Canada's lidar elevation model (HRDEM Mosaic),
and its 30 m model (MRDEM) where there is no lidar.

usage: python3 tools/fetch_dem.py REGION OUT.tif
"""
import json
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import rasterio
from pyproj import Transformer
from rasterio.transform import from_origin
from rasterio.vrt import WarpedVRT
from rasterio.warp import transform_bounds
from rasterio.windows import Window
from scipy.ndimage import distance_transform_edt
from shapely.geometry import Polygon, box, shape

BASE = "https://canelevation-dem.s3.ca-central-1.amazonaws.com/"
CELL = 4

region = json.load(open("tools/regions.json"))[sys.argv[1]]
west, south, east, north = transform_bounds("EPSG:4326", region["utm"], *region["bbox"])
transform = from_origin(west, north, CELL, CELL)
width, height = int((east - west) / CELL), int((north - south) / CELL)

index = json.load(urllib.request.urlopen(BASE + "mosaic_tile_index.geojson"))
to_index = Transformer.from_crs(4326, 3979, always_xy=True).transform
area = Polygon([to_index(*p) for p in region["area"]]).buffer(1000) if "area" in region else box(*transform_bounds("EPSG:4326", 3979, *region["bbox"]))
tiles = {f["properties"]["id"]: shape(f["geometry"]) for f in index["features"] if shape(f["geometry"]).intersects(area)}
print("tiles", list(tiles))

# Block by block, because a big region at 4 m doesn't fit in memory. Each block is read with a margin, for the rule about gaps below.
BLOCK, EDGE = 4096, 100 // CELL
grid = dict(crs=region["utm"], resampling=rasterio.enums.Resampling.bilinear)


def heights(top, left):
    """One block of heights, and how much of it is lidar."""
    y0, x0 = max(0, top - EDGE), max(0, left - EDGE)
    y1, x1 = min(height, top + BLOCK + EDGE), min(width, left + BLOCK + EDGE)
    part = np.full((y1 - y0, x1 - x0), np.nan, "float32")
    place = transform * rasterio.Affine.translation(x0, y0)
    spot = box(*transform_bounds(region["utm"], 3979, *rasterio.transform.array_bounds(y1 - y0, x1 - x0, place)))
    if not spot.intersects(area):  # in the box, but not in the region
        return top, left, np.full((min(BLOCK, height - top), min(BLOCK, width - left)), np.nan, "float32"), 0
    for tile, square in tiles.items():
        if not square.intersects(spot):
            continue
        try:
            with rasterio.open(f"/vsicurl/{BASE}hrdem-mosaic-2m/{tile}-mosaic-2m-dtm.tif", OVERVIEW_LEVEL=0) as src, \
                    WarpedVRT(src, transform=place, width=x1 - x0, height=y1 - y0, **grid) as vrt:
                data = vrt.read(1, masked=True)
        except rasterio.errors.RasterioIOError as err:
            print("skipped", tile, err)
            continue
        part = np.where(np.isnan(part) & ~data.mask, data.data, part)
    part[part < -20] = np.nan  # a few broken squares at the edge of the lidar; nothing here is that far below the sea
    gaps = np.isnan(part)
    here = np.s_[top - y0:min(height, top + BLOCK) - y0, left - x0:min(width, left + BLOCK) - x0]
    # Where nobody has flown lidar, such as the hills behind Shawnigan Lake, take the 30 m model. Not within 100 m of the lidar:
    # there a gap is mostly water or a hole of a few metres, and build_region.py carries a road straight across it.
    far = gaps if gaps.all() else distance_transform_edt(gaps) > EDGE
    if far[here].any():
        with rasterio.open(f"/vsicurl/{BASE}mrdem-30/mrdem-30-dtm.tif") as src, \
                WarpedVRT(src, transform=place, width=x1 - x0, height=y1 - y0, **grid) as vrt:
            rough = vrt.read(1, masked=True)
        part = np.where(far & ~rough.mask, rough.data, part)
    return top, left, part[here], np.mean(~gaps[here])


lidar = []
with rasterio.open(sys.argv[2], "w", driver="GTiff", width=width, height=height, count=1, dtype="float32", crs=region["utm"],
                   transform=transform, nodata=np.nan, compress="deflate", tiled=True, bigtiff="if_safer") as out, ThreadPoolExecutor(4) as pool:
    for top, left, part, share in pool.map(lambda at: heights(*at), [(y, x) for y in range(0, height, BLOCK) for x in range(0, width, BLOCK)]):
        out.write(part, 1, window=Window(left, top, part.shape[1], part.shape[0]))
        lidar.append(share * part.size)
        print(f"{len(lidar)} blocks, {100 * share:.0f}% lidar, {np.nanmin(part) if not np.isnan(part).all() else 0:.0f} to {np.nanmax(part) if not np.isnan(part).all() else 0:.0f} m", flush=True)
print("lidar covers %.0f%%" % (100 * sum(lidar) / width / height))
