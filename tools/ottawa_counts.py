"""Save the City of Ottawa's traffic counts as the list that build_region.py reads.

usage: python3 tools/ottawa_counts.py

They are on open.ottawa.ca, "Transportation Midblock Volume", one list a year since 2022 (Open Government Licence - City of Ottawa).
Each is a day's motor vehicles on one block, averaged over the year. The city's intersection counts add up all the streets that
meet there, so they don't say how much each one carries and are not used.
"""
import json
import re
import urllib.request

BASE = "https://services.arcgis.com/G6F8XLCl5KtAlZ2G/arcgis/rest/services/"
LISTS = {2022: "Midblock_Volume_2022_w_lat_long", 2023: "Transportation_Midblock_Volume_2023",
         2024: "Transportation_Midblock_Volumes_2024", 2025: "Transportation_Midblock_Volume_2025"}
VOLUME = "All_Motorized_Vehicles_AADT_24_", "Volume", "AADT_Volume"

newest = {}
for year, name in sorted(LISTS.items()):
    start, more = 0, True
    while more:
        url = f"{BASE}{name}/FeatureServer/0/query?where=1%3D1&outFields=*&outSR=4326&resultOffset={start}&f=json"
        page = json.load(urllib.request.urlopen(url))
        for row in page["features"]:
            a, at = row["attributes"], row.get("geometry")
            vehicles = next((a[k] for k in VOLUME if a.get(k)), 0)
            # "CRICHTON ST btwn THE MEWS LANE & ELECTRIC ST (__3Z0086)"
            street = re.split(r"\s+(?:btwn|between)\b", a["Midblock"], flags=re.I)[0]
            street = re.sub(r"\s*\(__.*|\s+[NESW]B$|\s+(NORTH|WEST|N/W|S/W) LEG$", "", street).strip()
            if vehicles > 0 and at:  # a few have no place
                newest[a["Geo_ID"]] = [round(at["y"], 5), round(at["x"], 5), street.title(), round(vehicles), year]
        start += len(page["features"])
        more = page.get("exceededTransferLimit", False)
    print(year, start)
rows = sorted(newest.values())
about = "Vehicles per day, both ways: [lat, lon, street, vehicles, year]. City of Ottawa open data, midblock volumes, newest at each spot since 2022. " \
        "Contains information licensed under the Open Government Licence - City of Ottawa."
with open("tools/sources/ottawa-counts.json", "w") as f:
    f.write(json.dumps({"about": about, "counts": rows}, ensure_ascii=False, separators=(",", ":")))
print(len(rows), "counts")
