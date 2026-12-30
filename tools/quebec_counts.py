"""Save traffic on the Quebec side of the Ottawa region as a list that build_region.py reads.

usage: python3 tools/quebec_counts.py EXTRACT.osm.pbf

Two lists on donneesquebec.ca, both CC BY 4.0:
- Ville de Gatineau, "Débits de circulation": the city's counts at intersections and between them. Each direction carries the
  same number, the total for both ways, so the pair is one count.
- Ministère des Transports et de la Mobilité durable, "Débit de circulation": the yearly average on each section of the
  numbered roads. The ministry works some of these out from counts nearby.
Their street names are short ("Savane") or missing, so each takes its street's name from the map.
"""
import json
import math
import re
import subprocess
import sys
import unicodedata

import osmium
import shapely
from pyproj import Transformer
from shapely.geometry import LineString, Point, shape

GATINEAU = "https://www.donneesquebec.ca/recherche/dataset/f1e7f552-278d-47d6-89c9-6aa9d3293bd1/resource/388e4ff5-e1f1-4c81-a734-79b907fcf236/download/comptage.json"
MINISTRY = "https://ws.mapserver.transports.gouv.qc.ca/swtq?service=wfs&version=2.0.0&request=getfeature&typename=ms:circulation_routier" \
           "&srsname=EPSG:4326&outputformat=geojson&bbox=44.3,-77.6,46.8,-73.8,urn:ogc:def:crs:EPSG::4326"
DRIVE = {k + end for k in ("motorway", "trunk", "primary", "secondary", "tertiary") for end in ("", "_link")} | {"unclassified", "residential", "living_street"}
WAY = {"Nord": 0, "Sud": 0, "Est": 90, "Ouest": 90}
TO_UTM = Transformer.from_crs(4326, 32618, always_xy=True)
TO_DEG = Transformer.from_crs(32618, 4326, always_xy=True)


def words(name):
    plain = unicodedata.normalize("NFD", name or "").encode("ascii", "ignore").decode().lower()
    return {{"st": "saint", "ste": "sainte"}.get(w, w) for w in re.findall(r"[a-z0-9]+", plain)} - {"rue", "boul", "boulevard", "chemin", "ch", "av", "avenue", "de", "la", "le", "les", "des", "du", "l", "d"}


def bearing(line, at):
    """Compass direction of the line near a point, 0 to 180, since a road runs both ways."""
    s = line.project(at)
    a, b = line.interpolate(max(0, s - 8)), line.interpolate(min(line.length, s + 8))
    return math.degrees(math.atan2(b.x - a.x, b.y - a.y)) % 180


def apart(a, b):
    return min((a - b) % 180, (b - a) % 180)


roads = []
for way in osmium.FileProcessor(sys.argv[1]).with_locations().with_filter(osmium.filter.KeyFilter("highway")):
    if way.is_way() and way.tags.get("highway") in DRIVE:
        at = [TO_UTM.transform(n.lon, n.lat) for n in way.nodes if n.location.valid()]
        if len(at) > 1:
            roads.append((way.tags.get("name"), LineString(at), words(way.tags.get("name")),
                          way.tags["highway"].startswith("motorway") or way.tags["highway"].endswith("_link") or way.tags.get("bicycle") == "no"))
tree = shapely.STRtree([line for _, line, *_ in roads])


def fits(i, p, heading, most):
    return apart(bearing(roads[i][1], p), heading) <= most


def street_named(p, names, heading, most):
    """The map's name for the nearest street here that has one of these names and runs the count's way, give or take."""
    for _, i in sorted((roads[i][1].distance(p), i) for i in tree.query(p, "dwithin", 40)):
        if roads[i][0] and any(n and n <= roads[i][2] for n in names) and fits(i, p, heading, most):
            return roads[i][0]


def street_under(p, heading):
    """The map's name for the street that a line lies on."""
    for _, i in sorted((roads[i][1].distance(p), i) for i in tree.query(p, "dwithin", 20)):
        if fits(i, p, heading, 35):
            # A road closed to bikes, or a ramp, has traffic of its own, which says nothing about the street beside or below it.
            return None if roads[i][3] else roads[i][0]


def fetch(url):
    # curl, because the ministry's server refuses Python's own downloader
    return json.loads(subprocess.run(["curl", "-sSfL", url], check=True, capture_output=True).stdout.decode("utf-8-sig"))["features"]


rows, lost = {}, 0
for f in fetch(GATINEAU):
    a, at = f["properties"], (f.get("geometry") or {}).get("coordinates")
    if not at or not at[0] or not a["DEBIT_TOTAL24H"] or a["DEBIT_TOTAL24H"] > 100000 or a["DIRECTION_CIRCULATION"] not in WAY:  # one bridge road is typed 127400 for 12740
        continue
    p = Point(TO_UTM.transform(*at[:2]))
    # "Savane & Nilphas-Richer" is a crossing, where NOM_APPROCHE is the street counted, if it is given.
    # When NOMRUE is a single street, that is the one counted, and NOM_APPROCHE is the street it crosses.
    # "Boussole (face au 81)" is a spot along one street.
    crossing = re.split(r"[&/]", re.sub(r"\(.*?\)", "", a["NOMRUE"] or ""))
    names = [words(n) for n in ([a["NOM_APPROCHE"]] if len(crossing) > 1 and a["NOM_APPROCHE"] else crossing)]
    # Of two names, only the direction tells which street it is. One name at a crossing is checked loosely, as the city calls every road
    # north, south, east or west. Away from a crossing there is nothing to mix up.
    alone = len(crossing) == 1 and (not a["NOM_APPROCHE"] or words(a["NOM_APPROCHE"]) == names[0])
    street = street_named(p, names, WAY[a["DIRECTION_CIRCULATION"]], 90 if alone else 60 if len(names) == 1 else 35)
    if not street:
        lost += 1
        continue
    spot = street, round(p.x / 30), round(p.y / 30)
    row = [round(at[1], 5), round(at[0], 5), street, round(a["DEBIT_TOTAL24H"]), a["ANNEE"]]
    if spot not in rows or (row[4], row[3]) > (rows[spot][4], rows[spot][3]):
        rows[spot] = row
print(len(rows), "Gatineau counts,", lost, "with no street")

city, lost = len(rows), 0
for f in fetch(MINISTRY):
    a = f["properties"]
    if not float(a["val_djma_annee_1"] or 0) or not f["geometry"]:
        continue
    for part in getattr(shape(f["geometry"]), "geoms", [shape(f["geometry"])]):
        line = LineString([TO_UTM.transform(*c[:2]) for c in part.coords])
        n = max(1, round(line.length / 400))
        for i in range(n):
            p = line.interpolate((i + .5) / n, normalized=True)
            if not len(tree.query(p, "dwithin", 1000)):  # past the edge of the map
                continue
            street = street_under(p, bearing(line, p))
            if not street:
                lost += 1
                continue
            lon, lat = TO_DEG.transform(p.x, p.y)
            rows["m", round(p.x), round(p.y)] = [round(lat, 5), round(lon, 5), street, round(float(a["val_djma_annee_1"])), int(float(a["djma_annee_1"]))]
print(len(rows) - city, "points on the ministry's roads,", lost, "with no street")
about = "Vehicles per day, both ways: [lat, lon, street, vehicles, year]. Débits de circulation, Ville de Gatineau, and Débit de circulation, " \
        "Ministère des Transports et de la Mobilité durable du Québec (yearly averages, some worked out from counts nearby), from Données Québec, " \
        "CC BY 4.0. Changed: street names are taken from OpenStreetMap, and road sections are turned into points."
with open("tools/sources/quebec-counts.json", "w") as f:
    f.write(json.dumps({"about": about, "counts": sorted(rows.values())}, ensure_ascii=False, separators=(",", ":")))
