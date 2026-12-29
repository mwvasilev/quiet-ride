"""What tools/regions.json says about one region."""
import json


def region(name):
    return json.load(open("tools/regions.json"))[name]


def inside(conf, lon, lat):
    """Is a point in the region? That is its box, or the area drawn inside the box when there is one."""
    west, south, east, north = conf["bbox"]
    if not (west <= lon <= east and south <= lat <= north):
        return False
    area = conf.get("area")
    if not area:
        return True
    odd = False
    for (ax, ay), (bx, by) in zip(area, area[1:] + area[:1]):
        if (ay > lat) != (by > lat) and lon < (bx - ax) * (lat - ay) / (by - ay) + ax:
            odd = not odd
    return odd
