"""Save bare-ground heights for a region at 4 m, from Canada's lidar elevation model (HRDEM Mosaic).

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

print("covered %.0f%%" % (100 * np.mean(~np.isnan(dem))), "range", np.nanmin(dem), np.nanmax(dem))
with rasterio.open(sys.argv[2], "w", driver="GTiff", width=width, height=height, count=1, dtype="float32",
                   crs=region["utm"], transform=transform, nodata=np.nan, compress="deflate") as out:
    out.write(dem, 1)
