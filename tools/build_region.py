"""Turn an OpenStreetMap extract into the files the app loads for one region.

usage: python3 tools/build_region.py REGION EXTRACT.osm.pbf DEM.tif
       python3 tools/build_region.py map EXTRACT.osm.pbf WORKDIR     (or toronto-map)

The first writes data/REGION.graph.gz (roads for the route finder). The second writes WORKDIR/*.geojson,
the input for the one map that lies under every region (see tools/build_tiles.sh).
The byte layout of the graph file is described in js/graph.js.
"""
import collections
import gzip
import json
import math
import os
import re
import sys

import numpy as np
import osmium
import rasterio
import scipy.sparse.linalg
import shapely
from pyproj import Transformer
from rasterio.features import rasterize
from rasterio.transform import from_origin
from rasterio.windows import Window
from scipy.ndimage import distance_transform_edt
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from shapely.geometry import LineString, Point, box, mapping
from shapely.ops import linemerge, polygonize, unary_union

import region as regions
from build_places import place_kind

REGION, PBF, DEM = sys.argv[1:4]
MAP_ONLY = REGION.endswith("map")
CONF = regions.region(REGION)
BBOX = CONF["bbox"]
TO_UTM = Transformer.from_crs(4326, CONF["utm"], always_xy=True)
if MAP_ONLY:
    WORK = DEM
    os.makedirs(WORK, exist_ok=True)
os.makedirs("data", exist_ok=True)

# How calm a stretch is. The app shows these four and nothing else.
AWAY, QUIET, SOME, BUSY = range(4)
# Vehicles a day. Up to 1,500 a street feels local; past 4,000 it is a steady stream.
QUIET_MAX, SOME_MAX = 1500, 4000
OLDEST_COUNT = 2010

DRIVE = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential",
         "living_street", "service", "road", "busway"}
PAVED = {"asphalt", "paved", "concrete", "concrete:plates", "concrete:lanes", "paving_stones", "bricks", "brick",
         "wood", "metal", "chipseal", "rubber"}
SMOOTH_GRAVEL = {"compacted", "fine_gravel", "gravel", "pebblestone", "unpaved"}
DIRT = {"ground", "dirt", "earth", "grass", "mud", "sand", "rock", "woodchips"}
SURF_PAVED, SURF_GRAVEL, SURF_ROUGH, SURF_UNKNOWN = range(4)
ALLOWED = {"yes", "designated", "permissive", "official"}
CLOSED = {"no", "private", "customers", "delivery", "permit", "military", "agricultural", "forestry"}


def inside(lon, lat):
    return regions.inside(CONF, lon, lat)


def surface_of(tags):
    """ROUGH covers dirt, single track and anything a trailer should not be on. UNKNOWN means nobody recorded it."""
    surface, kind = tags.get("surface", ""), tags["highway"]
    if tags.get("smoothness") in ("very_bad", "horrible", "very_horrible") or tags.get("mtb:scale", "0")[0] != "0" \
            or tags.get("mtb") == "designated" or tags.get("mtb:scale:imba", "0")[0] != "0" or tags.get("trail_visibility") in ("bad", "horrible"):
        return SURF_ROUGH
    if surface in PAVED:
        return SURF_PAVED
    if surface in SMOOTH_GRAVEL:
        return SURF_GRAVEL
    # Bridge decks come in every material, from "wood;metal_grid" to "fibre_reinforced_polymer_grate". Only a dirt one is rough.
    if surface and tags.get("bridge", "no") != "no" and not DIRT & set(surface.replace(",", ";").split(";")):
        return SURF_PAVED
    if surface:
        return SURF_ROUGH
    if kind == "track":
        return {"grade1": SURF_GRAVEL, "grade2": SURF_GRAVEL}.get(tags.get("tracktype"), SURF_ROUGH)
    # An unrecorded path that is not signed for bikes could be single track.
    if kind in ("path", "bridleway") and tags.get("bicycle") not in ("designated", "official"):
        return SURF_ROUGH
    return SURF_UNKNOWN


def is_trail(tags):
    """A way built or signed for bikes, in fair shape or better, paved or not. Its gravel is good enough for a trailer."""
    return tags["highway"] not in DRIVE and surface_of(tags) != SURF_ROUGH and tags.get("smoothness") != "bad" and (
        tags["highway"] == "cycleway" or tags.get("bicycle") in ("designated", "official"))


def ridable(tags):
    """'ride', 'walk' (a short link where you push the bike) or None. Steps are never included."""
    kind = tags["highway"].replace("_link", "")
    bike = tags.get("bicycle", "").lower()
    if bike in ("no", "private", "use_sidepath") or tags.get("area") == "yes":
        return None
    if tags.get("access") in CLOSED and bike not in ALLOWED:
        return None
    if kind in DRIVE:
        # Some bridge paths, such as those of the Golden Ears and Mission bridges, can only be reached along a ramp signed for bikes.
        if kind == "motorway" and not (tags["highway"] == "motorway_link" and bike in ("yes", "designated")):
            return None
        if (kind == "busway" and bike not in ALLOWED):
            return None
        if tags.get("service") in ("drive-through", "emergency_access") or tags.get("motorroad") == "yes":
            return None
        return "ride"
    # Trails that need real mountain biking skill are left out even for people who opt in to rough trails.
    if tags.get("mtb:scale", "0")[0] not in "01" or tags.get("smoothness") == "impassable":
        return None
    if bike == "dismount":
        return "walk"
    if kind == "cycleway":
        return "ride"
    if kind in ("path", "footway", "pedestrian", "bridleway"):
        if bike in ALLOWED or tags.get("mtb") in ALLOWED or "mtb:scale" in tags:
            return "ride"
        if kind == "path" and tags.get("surface") in PAVED | SMOOTH_GRAVEL and tags.get("foot") != "designated":
            return "ride"
        if kind in ("footway", "pedestrian") and tags.get("footway") not in ("sidewalk", "crossing", "traffic_island"):
            return "walk"
        return None
    return "ride" if kind == "track" else None


def lanes_for_bikes(tags):
    """(forward, backward) bike lane in each direction: 0 none, 1 painted, 2 separated from cars."""
    def level(value):
        if value.startswith("track") or value == "opposite_track":
            return 2
        return 1 if value in ("lane", "opposite_lane", "shoulder") else 0
    both = max(level(tags.get("cycleway", "")), level(tags.get("cycleway:both", "")))
    right, left = level(tags.get("cycleway:right", "")), level(tags.get("cycleway:left", ""))
    if tags.get("oneway") in ("yes", "1", "true"):
        fwd = max(both, right, left if tags.get("cycleway:left:oneway") != "-1" else 0)
        back = left if tags.get("cycleway:left:oneway") in ("-1", "no") else right if tags.get(
            "cycleway:right:oneway") in ("-1", "no") else level(tags.get("cycleway", "")) if tags.get(
            "cycleway", "").startswith("opposite") else 0
        return fwd, back
    fwd, back = max(both, right), max(both, left)
    if tags.get("cycleway:right:oneway") == "no":
        back = max(back, right)
    if tags.get("cycleway:left:oneway") == "no":
        fwd = max(fwd, left)
    return fwd, back


def oneway(tags):
    """(can ride forward, can ride backward)."""
    value = tags.get("oneway:bicycle") or tags.get("oneway") or (
        "yes" if tags.get("junction") in ("roundabout", "circular") else "no")
    if tags.get("cycleway", "").startswith("opposite"):
        value = "no"
    if value == "-1":
        return False, True
    return True, value not in ("yes", "1", "true")


def is_highway(kind, limit):
    """A road like the Malahat, much worse to ride along than a busy street in town."""
    limit = limit.split()[0]
    return kind in ("motorway", "trunk") and not (limit.isdigit() and int(limit) < 70) or limit.isdigit() and int(limit) >= 80


def estimate(tags):
    """Traffic guessed from the kind of road, used where nobody has counted."""
    kind = tags["highway"].replace("_link", "")
    if kind in ("motorway", "trunk", "primary", "secondary"):
        return BUSY
    if kind == "tertiary":
        # Victoria's counts say most collectors signed 40 or more are busy, and most signed 30 are not. Toronto's say most are busy, whatever the sign.
        # Of Ottawa's, 6 in 7 signed 40 are not busy, and nearly half of those signed 50 are, so there it starts at 50 ("busy_from").
        if CONF.get("busy_collectors"):
            return BUSY
        limit = tags.get("maxspeed", "30").split()[0]
        return BUSY if limit.isdigit() and int(limit) >= CONF.get("busy_from", 40) else SOME
    if kind == "unclassified":
        return SOME
    return QUIET


# ---------------------------------------------------------------- read OpenStreetMap

nodes = {}        # id -> (lon, lat), only for ridable ways
node_tags = {}
ways = []         # (tags, node ids, 'ride'|'walk')
signed = set()    # ways that a signed bike route follows
map_roads, coast, named = [], [], []
areas = collections.defaultdict(list)
places = []


TOWNS = {"city", "town", "village"}


# Shops, cafes and offices, whose number says where the middle of a town is.
CENTRE = {"cafe", "restaurant", "fast_food", "pub", "bar", "bank", "pharmacy", "library", "post_office", "ice_cream", "cinema", "townhall",
          "marketplace", "clinic", "dentist", "doctors"}
centre, people, known = [], {}, set()


def add_place(t, lon, lat, size=0):
    if MAP_ONLY and ("shop" in t or t.get("amenity") in CENTRE):
        centre.append((lon, lat))
    if t.get("place") and ("wikipedia" in t or "wikidata" in t):
        known.add(t.get("name"))
    if t.get("place") in TOWNS and t.get("population", "").isdigit():
        people[t.get("name")] = int(t["population"])
    kind = place_kind(t)
    if kind and t.get("name") and inside(lon, lat):
        places.append((t["name"], kind, lon, lat, t.get("place", ""), size))


def to_utm(geom):
    return shapely.transform(geom, lambda a: np.column_stack(TO_UTM.transform(a[:, 0], a[:, 1])))


GREEN = {("leisure", "park"), ("leisure", "nature_reserve"), ("leisure", "garden"), ("leisure", "golf_course"),
         ("boundary", "protected_area"), ("leisure", "common"), ("landuse", "recreation_ground"),
         ("landuse", "cemetery"), ("landuse", "grass"), ("landuse", "village_green")}
FACTORY = osmium.geom.WKBFactory()


class Routes(osmium.SimpleHandler):
    def relation(self, r):
        if r.tags.get("route") == "bicycle" and r.tags.get("state") != "proposed":
            signed.update(m.ref for m in r.members if m.type == "w")


Routes().apply_file(PBF)


class Reader(osmium.SimpleHandler):
    def node(self, n):
        t = {x.k: x.v for x in n.tags}
        if t:
            add_place(t, n.location.lon, n.location.lat)
            if t.get("highway") in ("traffic_signals", "crossing") or "barrier" in t or "crossing" in t:
                node_tags[n.id] = (n.location.lon, n.location.lat, t)

    def way(self, w):
        t = {x.k: x.v for x in w.tags}
        pts = [(n.ref, n.lon, n.lat) for n in w.nodes if n.location.valid()]
        if len(pts) < 2:
            return
        if t.get("natural") == "coastline":
            coast.append([(p[1], p[2]) for p in pts])
        if t.get("waterway") in ("river", "stream", "canal"):
            areas["stream"].append(LineString([(p[1], p[2]) for p in pts]))
        if "highway" in t and any(inside(p[1], p[2]) for p in pts):
            mode = ridable(t)
            t["signed"] = w.id in signed or t.get("lcn") == "yes" or t.get("cyclestreet") == "yes"
            if mode:
                for i, lon, lat in pts:
                    nodes[i] = (lon, lat)
                ways.append((t, [p[0] for p in pts], mode))
            map_roads.append((t, [(p[1], p[2]) for p in pts], mode))

    def area(self, a):
        t = {x.k: x.v for x in a.tags}
        water = t.get("natural") == "water" or t.get("waterway") == "riverbank"
        group = "water" if water else "wood" if t.get("natural") == "wood" or t.get("landuse") == "forest" else \
            "beach" if t.get("natural") in ("beach", "sand") else \
            "farm" if t.get("landuse") in ("farmland", "meadow", "orchard", "vineyard") else \
            "green" if any(t.get(k) == v for k, v in GREEN) else None
        # A town or village is a point on the map or an official boundary. An outline with neither is a housing group or a club.
        if t.get("place") in TOWNS and "boundary" not in t:
            t["place"] = "neighbourhood"
        kind = place_kind(t) if t.get("name") else None
        if not group and not kind and not (MAP_ONLY and ("shop" in t or t.get("amenity") in CENTRE)):
            return
        try:
            shape = shapely.from_wkb(FACTORY.create_multipolygon(a))
        except RuntimeError:
            return
        if group:
            areas[group].append(shape)
        if kind or not group:
            p = shape.representative_point()
            add_place(t, p.x, p.y, round(to_utm(shape).area / 1e4, 1))


Reader().apply_file(PBF, locations=True, filters=[osmium.filter.EmptyTagFilter()])
print("read", len(ways), "ridable ways,", len(map_roads), "roads for the map")

# ---------------------------------------------------------------- the sea

frame = box(*BBOX)
coast = linemerge([LineString(c) for c in coast if len(set(c)) > 1]) if coast else LineString()
coast = [list(g.coords) for g in getattr(coast, "geoms", [coast]) if not g.is_empty]
for c in coast:
    # An extract can stop a little short of the frame, which leaves the shore open and the land taken for sea. Carry it on to the edge.
    for end in (0, -1):
        tip = Point(c[end])
        if c[0] != c[-1] and frame.contains(tip) and frame.exterior.distance(tip) < 0.02:
            edge = frame.exterior.interpolate(frame.exterior.project(tip))
            c.insert(0 if end == 0 else len(c), (edge.x, edge.y))
shore = [g for g in (LineString(c).intersection(frame) for c in coast) if not g.is_empty]
shore = [p for g in shore for p in getattr(g, "geoms", [g]) if p.geom_type == "LineString"]
merged = unary_union(shore + [frame.exterior])
faces = list(polygonize(merged))
# Coastlines are drawn with land on the left and water on the right.
votes = collections.Counter()
tree = shapely.STRtree(faces)
for line in shore:
    xy = list(line.coords)
    for (ax, ay), (bx, by) in list(zip(xy, xy[1:]))[:: max(1, len(xy) // 12)]:
        d = math.hypot(bx - ax, by - ay)
        if d == 0:
            continue
        for side, weight in ((1, 1), (-1, -1)):
            probe = Point((ax + bx) / 2 + side * (by - ay) / d * 1e-6, (ay + by) / 2 - side * (bx - ax) / d * 1e-6)
            for i in tree.query(probe, "within"):
                votes[int(i)] += weight
sea = [f for i, f in enumerate(faces) if votes[i] > 0]
# Lakes too big to be whole in the extract, from tools/fetch_lakes.py.
for lake in json.load(open(CONF["lakes"]))["features"] if "lakes" in CONF else ():
    sea.append(shapely.geometry.shape(lake["geometry"]).intersection(frame))
print("sea pieces", len(sea), "covering %.0f%%" % (100 * sum(f.area for f in sea) / frame.area))

# ---------------------------------------------------------------- the map under every region

if MAP_ONLY:
    def dump(name, features):
        with open(f"{WORK}/{name}.geojson", "w") as f:
            for geometry, props, *zoom in features:
                f.write(json.dumps({"type": "Feature", **({"tippecanoe": {"minzoom": zoom[0]}} if zoom else {}), "properties": props, "geometry": mapping(geometry)}) + "\n")

    def clip(geoms, simplify=0.00002):
        for g in geoms:
            g = shapely.make_valid(g).intersection(frame).simplify(simplify)
            if not g.is_empty and g.area > 0:
                yield g

    dump("water", [(g, {}) for g in clip(sea + areas["water"])])
    dump("green", [(g, {"k": k}) for k in ("wood", "green", "farm", "beach") for g in clip(areas[k])])
    ROAD_RANK = {"motorway": 5, "trunk": 5, "primary": 4, "secondary": 4, "tertiary": 3, "unclassified": 2,
                 "residential": 2, "living_street": 2, "service": 1}
    roads = []
    for t, pts, mode in map_roads:
        kind = t["highway"].replace("_link", "")
        if kind in ROAD_RANK:
            roads.append((LineString(pts), {"r": ROAD_RANK[kind], "n": t.get("name", "")}))
        elif mode == "ride" or kind == "pedestrian":
            roads.append((LineString(pts), {"r": 0, "n": t.get("name", "")}))
    dump("roads", roads)
    WEIGHT = {"city": 0, "town": 1, "village": 1, "suburb": 2, "quarter": 3, "neighbourhood": 3, "hamlet": 3}
    # Many towns are in there twice, as a point and as a boundary. The point is where people say the town is.
    points = [(n, lon, lat) for n, _, lon, lat, p, size in places if p in TOWNS and not size]
    places = [x for x in places if not (x[4] in TOWNS and x[5] and any(
        n == x[0] and math.hypot(lon - x[2], lat - x[3]) < 0.15 for n, lon, lat in points))]

    # What a town is called officially says little about how much of a town it is: Central Saanich has more people than Sidney, but they are
    # spread over farmland. So go by the shops within a kilometre, each counted once, for a city before a town before a village.
    # OpenStreetMap has Gatineau at its city hall, a bridge away from Ottawa's, where one name hides the other. "names_at" moves such a name.
    moved = CONF.get("names_at", {})
    towns = [(n, k, *(moved.get(n) or (lon, lat)), p, size) for n, k, lon, lat, p, size in places if p in TOWNS]
    order = [("city", "town", "village").index(x[4]) for x in towns]
    spots = shapely.STRtree([to_utm(Point(x[2], x[3])) for x in towns])
    shops = collections.Counter()
    for spot in (to_utm(Point(p)) for p in centre):
        near = spots.query(spot, "dwithin", 1000)
        if len(near):
            shops[min(near, key=lambda i: (order[i], spots.geometries[i].distance(spot)))] += 1

    # Zoomed out, only a few big cities. Each step in adds the next biggest that are far enough from every name already there,
    # so a small town is only named early when it is the main place for a long way around.
    big = [people.get(x[0], 0) for x in towns]
    score = [shops[i] + (big[i] // 1000 if order[i] == 0 else 0) for i in range(len(towns))]
    steps = [(8, 20000, lambda i: order[i] == 0 and big[i] >= 75000 and shops[i] >= 60), (9, 10000, lambda i: big[i] >= 75000),
             (9, 20000, lambda i: shops[i] >= 60), (10, 5000, lambda i: shops[i] >= 15 or big[i] >= 40000),
             (11, 2500, lambda i: shops[i] >= 8 or big[i] >= 15000), (12, 0, lambda i: shops[i]), (13, 0, lambda i: True)]
    labels, waiting = [], sorted(range(len(towns)), key=lambda i: -score[i])
    for zoom, apart, enough in steps:
        for i in waiting[:]:
            n, k, lon, lat, p, _ = towns[i]
            gaps = [(spots.geometries[i].distance(to_utm(x[0])), x[1]["n"]) for x in labels]
            if any(n == other and gap < 13000 for gap, other in gaps):
                waiting.remove(i)  # a few are on the map twice
            elif enough(i) and all(gap >= apart for gap, _ in gaps):
                waiting.remove(i)
                labels.append((Point(lon, lat), {"n": n, "w": WEIGHT[p], "k": k, "s": -score[i], "z": zoom}, zoom))
    print("named from zoom:", {z: sorted(x[1]["n"] for x in labels if x[2] == z) for z in range(8, 14)})

    # Neighbourhoods come in a few at a time: each step in, the best known ones that are far enough from every name already there.
    # Best known means the most shops within 600 m, with a head start for those that have an article in Wikipedia or an entry in Wikidata.
    minor = [x for x in places if x[4] in WEIGHT and x[4] not in TOWNS]
    spots = [to_utm(Point(x[2], x[3])) for x in minor]
    shops = shapely.STRtree([to_utm(Point(p)) for p in centre])
    fame = [len(shops.query(spot, "dwithin", 600)) + 60 * (x[0] in known) + 100 * (x[4] == "suburb") for x, spot in zip(minor, spots)]
    shopping = re.compile(r"\b(Village|Corners?|Plaza|Centre)$")  # often a few blocks of shops
    waiting = sorted(range(len(minor)), key=lambda i: (-fame[i], minor[i][0]))
    near = [(x[2], to_utm(x[0]), x[1]["n"]) for x in labels]
    for zoom, apart in (11, 5000), (12, 2200), (13, 1200), (14, 600), (15, 0):
        at = np.array([(p.x, p.y) for z, p, _ in near if z <= zoom])
        later = []
        for i in waiting:
            (n, k, lon, lat, p, _), here = minor[i], (spots[i].x, spots[i].y)
            gap = np.hypot(*(at - here).T).min() if len(at) else 1e9
            if gap < apart or (zoom < 13 and shopping.search(n)):
                later.append(i)
                continue
            if any(n == other and spots[i].distance(spot) < 2000 for _, spot, other in near):
                continue  # on the map twice
            near.append((zoom, spots[i], n))
            at = np.vstack([at.reshape(-1, 2), here])
            labels.append((Point(lon, lat), {"n": n, "w": WEIGHT[p], "k": k, "z": zoom, "s": -fame[i]}, min(14, zoom)))
        waiting = later
        print(f"neighbourhoods by zoom {zoom}:", sum(x[1]["w"] in (2, 3) for x in labels))
    # Parks, lakes and beaches by their size in hectares, so that a pond or a corner park doesn't take the place of a landmark.
    for n, k, lon, lat, p, size in places:
        if p not in WEIGHT and k in ("Park", "Beach", "Lake"):
            size *= 4 if k == "Beach" else 1  # small on paper, but people know them
            zoom = 12 if size >= 15 else 13 if size >= 5 else 14 if size >= 1.5 else 15 if size >= 0.4 else 16
            labels.append((Point(lon, lat), {"n": n, "w": 4, "k": k, "z": zoom, "s": -round(size)}, min(14, zoom)))
    dump("labels", labels)
    sys.exit()

# ---------------------------------------------------------------- what is worth looking at, on a 10 m grid

CELL = 10
corners = [TO_UTM.transform(x, y) for x in BBOX[::2] for y in BBOX[1::2]]
X0, Y1 = min(c[0] for c in corners), max(c[1] for c in corners)
W, H = int((max(c[0] for c in corners) - X0) / CELL) + 1, int((Y1 - min(c[1] for c in corners)) / CELL) + 1
GRID = from_origin(X0, Y1, CELL, CELL)
FAR, BLOCK = 160, 2048  # no distance below looks further than FAR metres


def distance_to(geoms, minimum_area=0):
    """Metres to the nearest of these, right up to FAR and no more than roughly that beyond it. In blocks, to spare the memory."""
    shapes = [g for g in (to_utm(g) for g in geoms) if g.length > 0 and g.area >= minimum_area]
    if not shapes:
        return np.full((H, W), 1e6, "float32")
    mask = rasterize(shapes, out_shape=(H, W), transform=GRID, all_touched=True)
    out, edge = np.full((H, W), 1e6, "float32"), FAR // CELL + 1
    for top in range(0, H, BLOCK):
        for left in range(0, W, BLOCK):
            y0, x0 = max(0, top - edge), max(0, left - edge)
            part = mask[y0:top + BLOCK + edge, x0:left + BLOCK + edge]
            if part.any():
                out[top:top + BLOCK, left:left + BLOCK] = distance_transform_edt(part == 0)[top - y0:, left - x0:][:BLOCK, :BLOCK] * CELL
    return out


scenic_grid = np.zeros((H, W), "float32")
for geoms, area, near, far, score in (
    (sea, 0, 40, 160, 1.0), (areas["beach"], 0, 40, 160, 1.0), (areas["water"], 3000, 40, 150, 0.9),
    (areas["green"], 4000, 10, 50, 0.75), (areas["wood"], 4000, 10, 50, 0.7),
    (areas["stream"], 0, 20, 60, 0.45), (areas["farm"], 5000, 10, 60, 0.5),
):
    fade = np.clip((far - distance_to(geoms, area)) / (far - near), 0, 1)
    scenic_grid = np.maximum(scenic_grid, fade * score)
water_near = distance_to(sea + [a for a in areas["water"] if to_utm(a).area > 3000]) <= 80


def sample(grid, xy):
    col = np.clip(((xy[:, 0] - X0) / CELL).astype(int), 0, W - 1)
    row = np.clip(((Y1 - xy[:, 1]) / CELL).astype(int), 0, H - 1)
    return grid[row, col]


def height(xy):
    """Metres above the sea, NaN where the lidar has a gap. Read in blocks, because a big region doesn't fit in memory."""
    out = np.full(len(xy), np.nan)
    with rasterio.open(DEM) as src:
        t = src.transform
        c, r = (xy[:, 0] - t.c) / t.a - 0.5, (xy[:, 1] - t.f) / t.e - 0.5
        ci, ri = np.clip(np.floor(c).astype(int), 0, src.width - 2), np.clip(np.floor(r).astype(int), 0, src.height - 2)
        f, g = np.clip(c - ci, 0, 1), np.clip(r - ri, 0, 1)
        block = ri // BLOCK * 100000 + ci // BLOCK
        order = np.argsort(block, kind="stable")
        for here in np.split(order, np.flatnonzero(np.diff(block[order])) + 1):
            top, left = ri[here[0]] // BLOCK * BLOCK, ci[here[0]] // BLOCK * BLOCK
            dem = src.read(1, window=Window(left, top, min(BLOCK + 1, src.width - left), min(BLOCK + 1, src.height - top)))
            y, x, v, u = ri[here] - top, ci[here] - left, g[here], f[here]
            out[here] = (1 - v) * ((1 - u) * dem[y, x] + u * dem[y, x + 1]) + v * ((1 - u) * dem[y + 1, x] + u * dem[y + 1, x + 1])
    return out


# ---------------------------------------------------------------- traffic counts

counts = []
for source in [CONF["counts"]] if isinstance(CONF.get("counts"), str) else CONF.get("counts", []):
    for lat, lon, street, vehicles, year in json.load(open(source))["counts"]:
        if year >= OLDEST_COUNT:
            counts.append((*TO_UTM.transform(lon, lat), street, vehicles, year))
SUFFIX = {"street": "st", "avenue": "ave", "road": "rd", "drive": "dr", "place": "pl", "crescent": "cres",
          "boulevard": "blvd", "terrace": "terr", "lane": "ln", "court": "crt", "highway": "hwy",
          "trail": "trl", "circle": "crcl", "parkway": "pkwy", "gate": "gt", "gardens": "gdns", "grove": "grv", "heights": "hts", "circuit": "crct",
          "square": "sq", "ter": "terr", "north": "n", "south": "s", "east": "e", "west": "w", "park": "pk", "woods": "wds", "saint": "st", "mount": "mt"}


def street_key(name):
    return " ".join(SUFFIX.get(w, w) for w in name.lower().replace(".", "").replace("'", "").split())


# A count without a street, or on one that the map spells another way, belongs to the road it was taken on.
known_streets = {street_key(t["name"]) for t, _, _ in ways if t.get("name")}
counts = [(x, y, street if street_key(street) in known_streets else "", *rest) for x, y, street, *rest in counts]
if any(not c[2] for c in counts):
    roads = [(t["name"], LineString([TO_UTM.transform(*nodes[i]) for i in ids])) for t, ids, _ in ways if t.get("name") and t["highway"] in DRIVE]
    tree = shapely.STRtree([line for _, line in roads])
    for i, (x, y, street, *rest) in enumerate(counts):
        near = tree.query_nearest(Point(x, y), max_distance=15) if not street else ()
        if len(near):
            counts[i] = (x, y, roads[near[0]][0], *rest)
    print(len(counts), "counts,", sum(not c[2] for c in counts), "on no known street")
by_street = collections.defaultdict(list)
for i, c in enumerate(counts):
    by_street[street_key(c[2])].append(i)


# The kind of road each count was taken on. A main road often carries on under the same name as a quiet street,
# and its traffic says nothing about the quiet part.
lines = collections.defaultdict(list)
for t, ids, _ in ways:
    if t.get("name") and t["highway"] in DRIVE | {"primary_link", "secondary_link", "tertiary_link"}:
        lines[street_key(t["name"])].append((LineString([TO_UTM.transform(*nodes[i]) for i in ids]), t["highway"].replace("_link", "")))
count_kind = [min(((line.distance(Point(x, y)), kind) for line, kind in lines.get(street_key(street), ())), default=(0, None))[1]
              for x, y, street, _, _ in counts]


def count_for(name, kind, xy):
    """The newest count on this street and kind of road within 350 m, nearest first among equals; -1 if there is none."""
    best, pick = 1e9, -1
    middle = xy[len(xy) // 2]
    for i in by_street.get(street_key(name), ()) if name else ():
        if count_kind[i] != kind:
            continue
        d = math.hypot(counts[i][0] - middle[0], counts[i][1] - middle[1])
        if d <= 350 and d + 25 * (2027 - counts[i][4]) < best:
            best, pick = d + 25 * (2027 - counts[i][4]), i
    return pick


# ---------------------------------------------------------------- split ways into edges

seen = collections.Counter(i for _, ids, _ in ways for i in set(ids))
ends = {i for _, ids, _ in ways for i in (ids[0], ids[-1])}
blocked = {i for i, (_, _, t) in node_tags.items() if "barrier" in t and t.get("bicycle") not in ALLOWED and (
    t.get("access") in ("private", "no") or t.get("bicycle") == "no"
    or t["barrier"] in ("fence", "jersey_barrier", "wall", "debris", "stile", "turnstile", "kissing_gate",
                        "full-height_turnstile", "step"))}


def is_junction(i):
    return seen[i] > 1 or i in ends or i in blocked or (
        i in node_tags and (node_tags[i][2].get("highway") == "traffic_signals" or "barrier" in node_tags[i][2]))


class Edge:
    __slots__ = "a b pts xy kind mode fwd back cat lane surf name count scenic water beside link limit heavy trail rail route fast".split()


OLD_RAIL = {"abandoned", "disused", "razed"}
rail_names = {t["name"] for t, _, _ in ways if t.get("railway") in OLD_RAIL and "name" in t}

edges = []
for t, ids, mode in ways:
    kind = t["highway"].replace("_link", "")
    name = t.get("name") or ""
    fwd, back = oneway(t)
    lanes = lanes_for_bikes(t)
    if mode == "walk":
        fwd = back = True
    start = 0
    for k in range(1, len(ids)):
        if k < len(ids) - 1 and not is_junction(ids[k]):
            continue
        part, start = ids[start:k + 1], k
        e = Edge()
        e.a, e.b, e.pts = part[0], part[-1], [nodes[i] for i in part]
        if e.a in blocked or e.b in blocked:
            continue
        if not all(inside(*p) for p in e.pts):
            continue
        e.xy = np.column_stack(TO_UTM.transform(*zip(*e.pts)))
        length = np.hypot(*np.diff(e.xy, axis=0).T).sum()
        if length < 0.05 or (mode == "walk" and length > 200):
            continue
        e.kind, e.mode, e.fwd, e.back, e.name, e.surf = kind, mode, fwd, back, name, surface_of(t)
        e.trail = is_trail(t)
        e.rail = kind not in DRIVE and (t.get("railway") in OLD_RAIL or name in rail_names)
        e.route = t["signed"] and kind in DRIVE
        e.limit = t.get("maxspeed", "?")
        e.fast = is_highway(kind, e.limit)
        e.link = kind == "service" and t.get("service") in ("driveway", "parking_aisle", "alley")
        e.count = count_for(name, kind, e.xy) if kind in DRIVE and kind != "service" else -1
        if kind not in DRIVE:
            level = AWAY
        elif e.count >= 0:
            v = counts[e.count][3]
            level = QUIET if v <= QUIET_MAX else SOME if v <= SOME_MAX else BUSY
        else:
            level = estimate(t)
        e.lane = lanes
        e.heavy = level == BUSY
        e.cat = tuple(AWAY if lane == 2 and level >= SOME else level for lane in lanes)
        edges.append(e)
print("edges", len(edges))

if "--calibrate" in sys.argv:
    table = collections.defaultdict(list)
    for e in edges:
        if e.count >= 0:
            table[f"{e.kind} {e.limit}"].append(counts[e.count][3])
    for k, v in sorted(table.items()):
        print(f"{k:18} n={len(v):5} quartiles", np.percentile(v, [10, 25, 50, 75, 90]).astype(int),
              "quiet/some/busy %d/%d/%d" % tuple(np.round(100 * np.histogram(v, [0, QUIET_MAX + 1, SOME_MAX + 1, 1e9])[0] / len(v))))
    sys.exit()

# Keep what you can both reach and leave: the largest piece where every point connects to every other.
ids = {i: n for n, i in enumerate({i for e in edges for i in (e.a, e.b)})}
row = [ids[e.a] for e in edges if e.fwd] + [ids[e.b] for e in edges if e.back]
col = [ids[e.b] for e in edges if e.fwd] + [ids[e.a] for e in edges if e.back]
_, label = connected_components(coo_matrix((np.ones(len(row)), (row, col)), (len(ids),) * 2), connection="strong")
# On islands, the largest such piece of each island in the list, and nothing from the others.
pieces = {np.bincount(label).argmax(): None}
if "islands" in CONF:
    pieces = {}
    size = collections.Counter()
    for e in edges:
        if label[ids[e.a]] == label[ids[e.b]]:
            size[label[ids[e.a]]] += np.hypot(*np.diff(e.xy, axis=0).T).sum() / 1000
    big = [e for e in edges if size[label[ids[e.a]]] >= 5]
    for name, island in CONF["islands"].items():
        here = np.array(TO_UTM.transform(*island["at"]))
        near = min(big, key=lambda e: np.hypot(*(e.xy - here).T).min())
        assert label[ids[near.a]] not in pieces, name
        pieces[label[ids[near.a]]] = island
        print(f"{name}: {size[label[ids[near.a]]]:.0f} km")
    print("left out, km:", [round(v) for k, v in size.most_common() if k not in pieces and v > 1])
edges = [e for e in edges if label[ids[e.a]] in pieces and label[ids[e.b]] == label[ids[e.a]]]
for e in edges:
    # Too few people live on a small island to fill a road with 4,000 vehicles a day, whatever the map calls the road.
    if e.heavy and e.count < 0 and (pieces[label[ids[e.a]]] or {}).get("small"):
        e.heavy, e.cat = False, tuple(AWAY if lane == 2 else SOME for lane in e.lane)
print("connected edges", len(edges))

busy_lines = [LineString(e.pts) for e in edges if e.heavy]
busy_lines += [LineString(p) for t, p, _ in map_roads if t["highway"].startswith("motorway")]
busy_near = distance_to(busy_lines) <= 20

for e in edges:
    step = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(e.xy, axis=0).T))])
    at = np.linspace(0, step[-1], max(2, int(step[-1] / 15) + 1))
    line = np.column_stack([np.interp(at, step, e.xy[:, 0]), np.interp(at, step, e.xy[:, 1])])
    e.beside = bool(e.kind not in DRIVE and np.mean(sample(busy_near, line)) > 0.5)
    e.scenic = float(np.mean(sample(scenic_grid, line)))
    e.water = float(np.mean(sample(water_near, line)))
    # A street full of traffic is not a scenic one, whatever is beside it.
    if max(e.cat) == BUSY or e.beside:
        e.scenic *= 0.5

# ---------------------------------------------------------------- join edges that only pass through a point

at_node = collections.defaultdict(list)
for n, e in enumerate(edges):
    at_node[e.a].append(n)
    at_node[e.b].append(n)

signal_xy = [TO_UTM.transform(lon, lat) for lon, lat, t in node_tags.values()
             if t.get("highway") == "traffic_signals" or t.get("crossing") in ("traffic_signals", "pedestrian_signals")]
marked_xy = [TO_UTM.transform(lon, lat) for lon, lat, t in node_tags.values()
             if t.get("crossing") in ("marked", "uncontrolled", "zebra") or t.get("crossing:markings", "no") != "no"]
signals = shapely.STRtree([Point(p) for p in signal_xy])
marked = shapely.STRtree([Point(p) for p in marked_xy])
SIGNAL, CROSS_MARKED, CROSS_BARE, CYCLE_GATE = 1, 2, 4, 8


def node_flags(i):
    p = Point(TO_UTM.transform(*nodes[i]))
    flags = SIGNAL if len(signals.query(p, "dwithin", 28)) else 0
    if i in node_tags and node_tags[i][2].get("barrier") in ("cycle_barrier", "motorcycle_barrier", "chicane"):
        flags |= CYCLE_GATE
    around = [edges[n] for n in at_node[i]]
    busy = [e for e in around if e.heavy]
    if busy and len(busy) < len(around) and len(busy) >= 2 and not flags & SIGNAL:
        flags |= CROSS_MARKED if len(marked.query(p, "dwithin", 18)) else CROSS_BARE
    return flags


flags = {i: node_flags(i) for i in at_node}


def same(e, f):
    return (e.cat, e.lane, e.fwd, e.back) == (f.cat, f.lane, f.fwd, f.back) and all(
        getattr(e, k) == getattr(f, k) for k in ("mode", "surf", "name", "count", "beside", "link", "kind", "heavy", "trail", "rail", "route", "fast"))


def flip(e):
    e.a, e.b, e.pts, e.xy = e.b, e.a, e.pts[::-1], e.xy[::-1]
    e.fwd, e.back, e.cat, e.lane = e.back, e.fwd, e.cat[::-1], e.lane[::-1]


alive = [True] * len(edges)
for i, touching in at_node.items():
    if len(touching) != 2 or flags[i] or touching[0] == touching[1]:
        continue
    n, m = touching
    e, f = edges[n], edges[m]
    if e.b != i:
        flip(e)
    if f.a != i:
        flip(f)
    if not same(e, f) or e.a == f.b or len(e.pts) + len(f.pts) > 400:
        continue
    le, lf = (np.hypot(*np.diff(g.xy, axis=0).T).sum() for g in (e, f))
    e.scenic = (e.scenic * le + f.scenic * lf) / (le + lf)
    e.water = (e.water * le + f.water * lf) / (le + lf)
    e.b, e.pts, e.xy = f.b, e.pts + f.pts[1:], np.vstack([e.xy, f.xy[1:]])
    alive[m] = False
    at_node[f.b] = [n if k == m else k for k in at_node[f.b]]
    at_node[i] = []
edges = [e for e, ok in zip(edges, alive) if ok]
ids = {i: n for n, i in enumerate(dict.fromkeys(i for e in edges for i in (e.a, e.b)))}
share = collections.Counter()
for e in edges:
    share[e.kind in DRIVE, e.surf] += np.hypot(*np.diff(e.xy, axis=0).T).sum() / 1000
print("km by (is a road, surface):", {k: round(v) for k, v in sorted(share.items())})
print("joined to", len(edges), "edges and", len(ids), "nodes")

# ---------------------------------------------------------------- hills

spans = set()       # pieces of road carried over or under the ground, where the lidar shows the wrong height
for t, way_ids, _ in ways:
    if t.get("bridge", "no") != "no" or t.get("tunnel", "no") != "no":
        for p, q in zip(way_ids, way_ids[1:]):
            spans |= {(nodes[p], nodes[q]), (nodes[q], nodes[p])}
STEP = 10           # metres between the heights used
STEEP = 0.06
# How far along a way, in metres, its height is evened out. Roads and railways were dug and filled to a steady slope, but the
# lidar squares beside a cutting or a bank also take in the hillside, and a road rebuilt since then still shows the old hill.
EVEN = {"motorway": 60, "trunk": 60, "primary": 60, "secondary": 40}
EVEN_RAIL, EVEN_OTHER = 120, 15


def fit_heights():
    """Heights at every node and every STEP metres along every edge, fitted together so that edges agree where they meet.

    Minimises the squared distance to the lidar plus EVEN^2 times the squared slope. Points far from the fit then count for
    less, which is what drops a bank or an old hill. Points on bridges and in tunnels don't count, so those run straight.
    """
    points = [np.array([TO_UTM.transform(*nodes[i]) for i in ids])]
    trust, scale, rows, inside_of = [np.zeros(len(ids))], [np.full(len(ids), 3.0)], [], []
    first = len(ids)
    for e in edges:
        step = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(e.xy, axis=0).T))])
        n = max(1, int(round(step[-1] / STEP)))
        at = np.linspace(0, step[-1], n + 1)
        line = np.column_stack([np.interp(at, step, e.xy[:, 0]), np.interp(at, step, e.xy[:, 1])])
        over = np.array([pair in spans for pair in zip(e.pts, e.pts[1:])])
        over = over[np.clip(np.searchsorted(step, at, "right") - 1, 0, len(over) - 1)]
        number = np.concatenate([[ids[e.a]], np.arange(first, first + n - 1), [ids[e.b]]])
        first += n - 1
        each = step[-1] / n
        even = EVEN_RAIL if e.rail else EVEN.get(e.kind.replace("_link", ""), EVEN_OTHER)
        points.append(line[1:-1])
        trust.append(np.where(over[1:-1], 0, each))
        scale.append(np.full(n - 1, 1.0 if e.rail else 3.0))
        trust[0][number[0]] += 0 if over[0] else each / 2
        trust[0][number[-1]] += 0 if over[-1] else each / 2
        rows.append((number[:-1], number[1:], np.full(n, even ** 2 / max(each, 0.5))))
        inside_of.append((at, number))
    points, trust, scale = np.concatenate(points), np.concatenate(trust), np.concatenate(scale)
    p, q, stiff = (np.concatenate(v) for v in zip(*rows))
    lidar = height(points)
    trust[np.isnan(lidar)] = 0
    lidar = np.nan_to_num(lidar)
    size = len(points)
    slope = scipy.sparse.coo_matrix((np.concatenate([stiff, stiff, -stiff, -stiff]), (np.concatenate([p, q, p, q]),
                                    np.concatenate([p, q, q, p]))), (size, size)).tocsc()
    slope, steep = slope.tocsr(), slope.diagonal()
    weight, fit = np.ones(size), lidar
    for _ in range(6):
        w = trust * weight + 1e-6
        # Solved step by step from the last answer, which needs far less memory than an exact solution and ends within a centimetre of it.
        easy = scipy.sparse.linalg.LinearOperator((size, size), lambda v: v / (steep + w))
        fit, left_over = scipy.sparse.linalg.cg(slope + scipy.sparse.diags(w, format="csr"), w * lidar, x0=fit, rtol=1e-7, maxiter=5000, M=easy)
        assert not left_over, "the heights did not settle"
        weight = 1 / np.maximum(1, np.abs(fit - lidar) / scale)
    return fit, inside_of


def climb(at, h):
    """Up and steep metres each way."""
    total, n = at[-1], len(at)
    # Drop wiggles under 1 m so flat trails stay flat.
    keep = [h[0]]
    trend = 0
    for v in h[1:-1]:
        d = v - keep[-1]
        if d * trend > 0:
            keep[-1] = v
        elif abs(d) >= 1:
            keep.append(v)
            trend = d
    if len(keep) > 1 and (h[-1] - keep[-1]) * trend > 0:
        keep[-1] = h[-1]
    else:
        keep.append(h[-1])
    d = np.diff(keep)
    up, down = d[d > 0].sum(), -d[d < 0].sum()
    span = max(1, round(40 / (at[1] - at[0]))) if n > 5 else n - 1
    grade = (h[span:] - h[:-span]) / (at[span:] - at[:-span]) if total >= 30 else np.zeros(1)
    each = total / len(grade)
    return (up, down, (grade > STEEP).sum() * each, (grade < -STEEP).sum() * each,
            max(0, grade.max()) * 100, max(0, -grade.min()) * 100, total)


fitted, along = fit_heights()
node_h = fitted[:len(ids)]

# ---------------------------------------------------------------- write the graph

names = {"": 0}
used_counts = {}
cols = collections.defaultdict(list)
geom, geom_at = [], [0]
for e, (at, number) in zip(edges, along):
    a, b = ids[e.a], ids[e.b]
    up, down, steep_f, steep_b, max_f, max_b, length = climb(at, fitted[number])
    line = shapely.simplify(LineString(e.xy), 1.5)
    keep = {tuple(p) for p in line.coords}
    pts = [p for p, q in zip(e.pts, e.xy) if tuple(q) in keep]
    cols["a"].append(a)
    cols["b"].append(b)
    cols["len"].append(round(length * 10))
    cols["up"].append(round(up * 10))
    cols["down"].append(round(down * 10))
    cols["steepUp"].append(round(steep_f))
    cols["steepDown"].append(round(steep_b))
    cols["maxUp"].append(min(255, round(max_f * 5)))
    cols["maxDown"].append(min(255, round(max_b * 5)))
    cols["way"].append(e.fwd | e.back << 1 | (e.mode == "walk") << 2 | e.beside << 3 | e.link << 4 | e.surf << 5 | e.heavy << 7 | e.trail << 8 | e.route << 9 | (e.fast and e.heavy) << 11)  # bit 10 is for mark_separated.py
    cols["calm"].append(e.cat[0] | e.cat[1] << 2 | e.lane[0] << 4 | e.lane[1] << 6)
    cols["scenic"].append(round(e.scenic * 255))
    cols["water"].append(round(e.water * 255))
    cols["name"].append(names.setdefault(e.name, len(names)))
    cols["count"].append(0 if e.count < 0 else used_counts.setdefault(e.count, len(used_counts) + 1))
    lon, lat = (np.round(np.array(v) * 1e5).astype(int) for v in zip(*pts))
    geom += [v for p in zip(np.diff(lon), np.diff(lat)) for v in p]
    geom_at.append(len(geom))

TYPES = {"a": "u4", "b": "u4", "len": "u4", "up": "u2", "down": "u2", "steepUp": "u2", "steepDown": "u2",
         "name": "u2", "count": "u2", "way": "u2"}
blocks = [("lon", "i4", [round(nodes[i][0] * 1e5) for i in ids]), ("lat", "i4", [round(nodes[i][1] * 1e5) for i in ids]),
          ("geomAt", "u4", geom_at)]
blocks += [(k, TYPES[k], cols[k]) for k in TYPES]
blocks += [("height", "i2", np.round(node_h * 10)), ("geom", "i2", geom)]
blocks += [(k, "u1", v) for k, v in cols.items() if k not in TYPES]
blocks += [("flags", "u1", [flags[i] for i in ids])]
head = {"region": REGION, "name": CONF["name"], "bbox": BBOX, "center": CONF["center"],
        "islands": "islands" in CONF, "blocks": [], "names": list(names),
        "counts": [[counts[i][3], counts[i][4]] for i in used_counts]}
body = b""
for key, kind, values in blocks:
    raw = np.array(values, kind)
    assert np.array_equal(raw, np.array(values)), key
    head["blocks"].append([key, kind, len(raw)])
    body += raw.tobytes() + b"\0" * (-len(raw.tobytes()) % 4)
text = json.dumps(head, separators=(",", ":")).encode()
text += b" " * (-(len(text) + 4) % 4)
blob = gzip.compress(len(text).to_bytes(4, "little") + text + body, 9, mtime=0)
open(f"data/{REGION}.graph.gz", "wb").write(blob)
print("graph file", len(blob) // 1024, "KB")
