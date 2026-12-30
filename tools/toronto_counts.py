"""Turn the City of Toronto's traffic counts into the list that build_region.py reads.

usage: python3 tools/toronto_counts.py svc_most_recent_summary_data.csv

The file is on open.toronto.ca, "Traffic Volumes - Midblock Vehicle Speed, Volume and Classification Counts" (Open Government
Licence - Toronto). It has the newest count at each spot: vehicles in a day, both ways together. Weekdays where they are known.
"""
import csv
import json
import re
import sys

rows = []
for row in csv.DictReader(open(sys.argv[1], encoding="utf-8-sig")):
    vehicles, year = row["avg_weekday_daily_vol"] or row["avg_daily_vol"], int(row["latest_count_date_start"][:4])
    # "Elm Ave: Mount Pleasant Rd - Sherbourne St N". The few that are written another way have no street, and are matched by where they are.
    street = row["location_name"].split(":")[0].strip() if ":" in row["location_name"] else ""
    if "(id" in street or "Ramp" in street:
        continue  # lanes behind houses
    if vehicles and float(vehicles) > 0 and year >= 2010:
        rows.append([round(float(row["latitude"]), 5), round(float(row["longitude"]), 5), re.sub(r"\s+", " ", street), round(float(vehicles)), year])
rows.sort()
about = "Vehicles per day, both ways: [lat, lon, street, vehicles, year]. City of Toronto open data, midblock traffic counts, newest at each spot since 2010. " \
        "Contains information licensed under the Open Government Licence - Toronto."
with open("tools/sources/toronto-counts.json", "w") as f:
    f.write(json.dumps({"about": about, "counts": rows}, ensure_ascii=False, separators=(",", ":")))
print(len(rows), "counts,", sum(not r[2] for r in rows), "without a street")
