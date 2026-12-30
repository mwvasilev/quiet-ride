"""Save bare-ground heights for a region at 4 m, from Canada's lidar elevation model (HRDEM Mosaic),
and its 30 m model (MRDEM) where there is no lidar.

usage: python3 tools/fetch_dem.py REGION OUT.tif
"""
import json
import sys
import urllib.request

import numpy as np
import rasterio
from rasterio.transform import from_origin
from rasterio.vrt import WarpedVRT
from rasterio.warp import transform_bounds
from rasterio.windows import Window
from scipy.ndimage import distance_transform_edt
from shapely.geometry import box, shape

BASE = "https://canelevation-dem.s3.ca-central-1.amazonaws.com/"
CELL = 4

region = json.load(open("tools/regions.json"))[sys.argv[1]]
west, south, east, north = transform_bounds("EPSG:4326", region["utm"], *region["bbox"])
transform = from_origin(west, north, CELL, CELL)
width, height = int((east - west) / CELL), int((north - south) / CELL)

index = json.load(urllib.request.urlopen(BASE + "mosaic_tile_index.geojson"))
area = box(*transform_bounds("EPSG:4326", 3979, *region["bbox"]))
tiles = [f["properties"]["id"] for f in index["features"] if shape(f["geometry"]).intersects(area)]
print("tiles", tiles)

dem = np.full((height, width), np.nan, "float32")
for tile in tiles:
    url = f"/vsicurl/{BASE}hrdem-mosaic-2m/{tile}-mosaic-2m-dtm.tif"
    try:
        with rasterio.open(url, OVERVIEW_LEVEL=0) as src, WarpedVRT(
            src, crs=region["utm"], transform=transform, width=width, height=height,
            resampling=rasterio.enums.Resampling.bilinear,
        ) as vrt:
            data = vrt.read(1, masked=True)
    except rasterio.errors.RasterioIOError as err:
        print("skipped", tile, err)
        continue
    dem = np.where(np.isnan(dem) & ~data.mask, data.data, dem)

dem[dem < -20] = np.nan  # a few broken squares at the edge of the lidar; nothing here is that far below the sea
print("lidar covers %.0f%%" % (100 * np.mean(~np.isnan(dem))), "range", np.nanmin(dem), np.nanmax(dem))

# Where nobody has flown lidar, such as the hills behind Shawnigan Lake, take the 30 m model. Not within 100 m of the lidar:
# there a gap is mostly water or a hole of a few metres, and build_region.py carries a road straight across it.
# Block by block, because the distances for a whole region at once take 10 GB.
BLOCK, EDGE = 4096, 100 // CELL
gaps = np.isnan(dem)
with rasterio.open(f"/vsicurl/{BASE}mrdem-30/mrdem-30-dtm.tif") as src, WarpedVRT(
    src, crs=region["utm"], transform=transform, width=width, height=height, resampling=rasterio.enums.Resampling.bilinear,
) as vrt:
    for top in range(0, height, BLOCK):
        for left in range(0, width, BLOCK):
            y0, x0 = max(0, top - EDGE), max(0, left - EDGE)
            part = gaps[y0:top + BLOCK + EDGE, x0:left + BLOCK + EDGE]
            far = part if part.all() else distance_transform_edt(part) > EDGE
            here = np.s_[top:top + BLOCK, left:left + BLOCK]
            far = far[top - y0:, left - x0:][:dem[here].shape[0], :dem[here].shape[1]]
            if far.any():
                rough = vrt.read(1, window=Window(left, top, far.shape[1], far.shape[0]), masked=True)
                dem[here][far & ~rough.mask] = rough.data[far & ~rough.mask]
print("with the 30 m model %.0f%%" % (100 * np.mean(~np.isnan(dem))))

with rasterio.open(sys.argv[2], "w", driver="GTiff", width=width, height=height, count=1, dtype="float32",
                   crs=region["utm"], transform=transform, nodata=np.nan, compress="deflate") as out:
    out.write(dem, 1)
