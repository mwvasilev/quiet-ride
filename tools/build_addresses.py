"""Build the street address list for one region from Statistics Canada's National Address Register.

usage: python3 tools/build_addresses.py REGION NAR.zip     (needs pyarrow; "province" in regions.json says which to read)

The register is at https://www150.statcan.gc.ca/n1/pub/46-26-0002/2022001/202612.zip (1.6 GB).
Writes data/REGION.addresses.json as {"origin": [lat, lon], "streets": [[street, city, numbers, lats, lons], ...]}.
lats and lons are in 1e-5 degrees, each as the difference from the one before it and the first from the origin, because
small numbers compress well. js/addr.js puts them back together.
"""
import collections
import gzip
import json
import re
import sys
import zipfile

import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.csv as csv

from region import inside

region, path = sys.argv[1:3]
conf = json.load(open("tools/regions.json"))[region]
west, south, east, north = conf["bbox"]
PLACE = ["BG_LATITUDE", "BG_LONGITUDE", "BF_REPPOINT_LATITUDE", "BF_REPPOINT_LONGITUDE"]
TEXT = ["CIVIC_NO", "CIVIC_NO_SUFFIX", "OFFICIAL_STREET_NAME", "OFFICIAL_STREET_TYPE", "OFFICIAL_STREET_DIR",
        "CSD_ENG_NAME", "CSD_TYPE_ENG_CODE", "MAIL_MUN_NAME"]
MUNICIPALITY = {"CY", "DM", "T", "VL", "C", "CV", "MU", "TP", "MÉ", "V"}  # the rest are reserves and unincorporated areas, better known by their mailing city
# So are the municipalities that a region lists under "mailing": people say Chemainus and Crofton, not North Cowichan.
# In French the kind of street comes first: Rue Laurier, Boulevard Maloney Est. js/addr.js knows these words too.
FRENCH = {"RUE": "Rue", "CH": "Chemin", "BOUL": "Boulevard", "AV": "Avenue", "ROUTE": "Route", "RTE": "Route", "MONTÉE": "Montée", "IMP": "Impasse", "RANG": "Rang",
          "ALLÉE": "Allée", "PLACE": "Place", "CROIS": "Croissant", "PROM": "Promenade", "CÔTE": "Côte", "CERCLE": "Cercle", "TSSE": "Terrasse", "SENT": "Sentier",
          "RLE": "Ruelle"}
FRENCH_SIDE = {"N": "Nord", "S": "Sud", "E": "Est", "O": "Ouest", "W": "Ouest"}


def street_name(street, kind, side):
    # "W 41st Ave" is how people write it in BC, not "41st Ave W". In Ontario it is "Queen St W".
    if kind in FRENCH and "24" in str(conf.get("province")):
        parts = FRENCH[kind], street, FRENCH_SIDE.get(side, side)
    else:
        parts = (street, kind, side) if conf.get("side") == "last" else (side, street, kind)
    return " ".join(filter(None, parts))


streets = collections.defaultdict(dict)
with zipfile.ZipFile(path) as z:
    for name in z.namelist():
        if not re.search(rf"Address_({conf.get('province', 59)})_.*\.csv$", name):
            continue
        table = csv.read_csv(z.open(name), convert_options=csv.ConvertOptions(
            include_columns=TEXT + PLACE, column_types={**{k: pa.string() for k in TEXT}, **{k: pa.float64() for k in PLACE}}))
        lat, lon = (pc.coalesce(table[a], table[b]) for a, b in ((PLACE[0], PLACE[2]), (PLACE[1], PLACE[3])))
        keep = pc.and_(pc.and_(pc.greater(lat, south), pc.less(lat, north)), pc.and_(pc.greater(lon, west), pc.less(lon, east)))
        rows = table.select(TEXT).append_column("lat", lat).append_column("lon", lon).filter(keep)
        for number, suffix, street, kind, side, city, sort, mail, y, x in zip(*(c.to_pylist() for c in rows.columns)):
            if not number or not street or not inside(conf, x, y):
                continue
            whole = street_name(street, kind, side)
            mail = re.sub(r"(?<=-)(De|Des|Du|La|Le|Les|Et)(?=-)", lambda m: m[0].lower(), mail.title())
            # The register gives a few hundred homes near Wakefield and Winchester a mailing city at the other end of the province.
            by_mail = (sort not in MUNICIPALITY or city in conf.get("mailing", ())) and mail not in conf.get("wrong_mailing", ())
            town = mail if by_mail else city
            streets[whole, town].setdefault((int(number), suffix or ""), (round(y * 1e5), round(x * 1e5)))

# A few homes have no town in the register. They get the one of the closest home that has.
def spot(homes):
    y, x = next(iter(homes.values()))
    return x * 0.66 + y * 1j


known = [(spot(homes), town) for (_, town), homes in streets.items() if town]
for street, town in [key for key in streets if not key[1]]:
    homes = streets.pop((street, town))
    for number, at in homes.items():
        streets[street, min(known, key=lambda k: abs(k[0] - spot({0: at})))[1]].setdefault(number, at)

origin = [south, west]
out = []
for (street, town), homes in sorted(streets.items()):
    homes = sorted(homes.items())
    row = [street, town, [n if not s else f"{n}{s}" for (n, s), _ in homes]]
    for k in (0, 1):
        values = [round(origin[k] * 1e5)] + [at[k] for _, at in homes]
        row.append([b - a for a, b in zip(values, values[1:])])
    out.append(row)
text = json.dumps({"origin": origin, "streets": out}, ensure_ascii=False, separators=(",", ":"))
open(f"data/{region}.addresses.json", "w").write(text)
print(len(out), "streets,", sum(len(r[2]) for r in out), "addresses,", len(text) // 1024, "KB,", len(gzip.compress(text.encode())) // 1024, "KB sent")
print(collections.Counter(r[1] for r in out))
