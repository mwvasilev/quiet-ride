"""Build the lists that the app searches for one region.

usage: python3 tools/build_places.py REGION EXTRACT.osm.pbf [OVERTURE_RELEASE]

Writes data/REGION.places.json from OpenStreetMap and, when a release such as 2026-12-16.0 is given,
data/REGION.businesses.json from Overture Maps. The two stay in separate files because their licences differ.
Each row is [name, kind, lon, lat, hectares, street, other names], without empty values at the end.
"""
import json
import os
import re
import sys
import unicodedata

from region import inside

AMENITY = {"cafe": "Café", "ice_cream": "Ice cream", "bakery": "Bakery", "pub": "Pub", "bar": "Bar",
           "restaurant": "Restaurant", "fast_food": "Restaurant", "library": "Library", "marketplace": "Market",
           "ferry_terminal": "Ferry terminal", "school": "School", "kindergarten": "Preschool", "childcare": "Childcare",
           "university": "University", "college": "College", "hospital": "Hospital", "clinic": "Clinic",
           "doctors": "Clinic", "dentist": "Dentist", "pharmacy": "Pharmacy", "cinema": "Cinema", "theatre": "Theatre",
           "community_centre": "Community centre", "place_of_worship": "Place of worship", "bank": "Bank",
           "fuel": "Gas station", "post_office": "Post office", "townhall": "City hall", "courthouse": "Courthouse",
           "veterinary": "Vet", "social_facility": "Community service", "arts_centre": "Arts centre"}
LEISURE = {"park": "Park", "nature_reserve": "Park", "garden": "Park", "playground": "Playground", "marina": "Marina",
           "sports_centre": "Recreation centre", "swimming_pool": "Pool", "golf_course": "Golf course",
           "ice_rink": "Ice rink", "stadium": "Stadium", "pitch": "Sports field", "fitness_centre": "Gym"}
NATURAL = {"beach": "Beach", "peak": "Hilltop", "bay": "Bay", "cape": "Point"}
TOURISM = {"museum": "Museum", "attraction": "Attraction", "viewpoint": "Viewpoint", "gallery": "Gallery", "zoo": "Zoo",
           "camp_site": "Campground", "hotel": "Hotel", "motel": "Hotel", "hostel": "Hostel", "guest_house": "Guest house"}
SHOP = {"supermarket": "Groceries", "mall": "Shopping centre", "bakery": "Bakery", "farm": "Farm stand",
        "bicycle": "Bike shop", "convenience": "Corner store"}
# Common first names, from the United States census of 1990.
GIVEN = set(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "given_names.txt")).read().split())
# Named things that are no use as somewhere to ride to.
SKIP = {"parking", "parking_space", "bench", "bicycle_parking", "atm", "vending_machine", "waste_basket", "toilets",
        "drinking_water", "charging_station", "bicycle_rental", "car_sharing", "post_box", "recycling", "telephone"}


def place_kind(t):
    """A plain word for what a named OpenStreetMap object is, or None when it is not a place to search for."""
    if t.get("amenity") in SKIP or "highway" in t or "route" in t or "waterway" in t or "power" in t:
        return None
    for key, words in (("amenity", AMENITY), ("leisure", LEISURE), ("natural", NATURAL)):
        if t.get(key) in words:
            return words[t[key]]
    if t.get("water") in ("lake", "pond"):
        return "Lake"
    if t.get("tourism") in TOURISM:
        return TOURISM[t["tourism"]]
    if "shop" in t:
        return SHOP.get(t["shop"], "Shop")
    if t.get("place") in ("city", "town", "village", "suburb", "neighbourhood", "hamlet", "quarter", "locality"):
        return "Neighbourhood" if t["place"] in ("suburb", "neighbourhood", "quarter", "locality") else "Town"
    if t.get("place") in ("island", "islet"):
        return "Island"
    if "healthcare" in t:
        return "Clinic"
    if t.get("landuse") == "cemetery":
        return "Cemetery"
    if "historic" in t:
        return "Historic site"
    if t.get("public_transport") == "station" or t.get("aeroway") == "aerodrome":
        return "Station" if "public_transport" in t else "Airport"
    if any(k in t for k in ("amenity", "office", "craft", "building", "leisure", "tourism")) \
            or t.get("landuse") in ("institution", "commercial", "retail", "industrial", "education", "religious", "military"):
        return "Place"
    return None


RANK = ["Town", "Neighbourhood", "Hospital", "Beach", "Park", "Lake", "Attraction", "Museum", "Library"]


def trim(row):
    while row[-1] in ("", 0):
        row.pop()
    return row


def write(path, rows):
    """Keep one row for each name in each block or so."""
    found = {}
    for row in sorted(rows, key=lambda r: (r[1] == "Place", RANK.index(r[1]) if r[1] in RANK else 99, -r[4], not r[5], r)):
        found.setdefault((row[0].lower(), round(row[2] / 0.006), round(row[3] / 0.004)), row)
    with open(path, "w") as f:
        json.dump([trim(r[:]) for r in found.values()], f, ensure_ascii=False, separators=(",", ":"))
    print(path, len(found), "places,", os.path.getsize(path) // 1024, "KB")


def from_osm(path, conf):
    import numpy as np
    import osmium
    import shapely

    factory, rows = osmium.geom.WKBFactory(), []

    def add(t, lon, lat, size=0):
        if not inside(conf, lon, lat):
            return
        others = {t[k] for k in ("alt_name", "old_name", "official_name", "short_name", "loc_name", "name:en") if t.get(k)} - {t["name"]}
        rows.append([t["name"], place_kind(t), round(lon, 5), round(lat, 5), size, t.get("addr:street", ""),
                     " ".join(sorted(others)).replace(";", " ")])

    class Reader(osmium.SimpleHandler):
        def node(self, n):
            if "name" in n.tags:
                t = {x.k: x.v for x in n.tags}
                if place_kind(t):
                    add(t, n.location.lon, n.location.lat)

        def area(self, a):
            if "name" not in a.tags:
                return
            t = {x.k: x.v for x in a.tags}
            if not place_kind(t):
                return
            try:
                shape = shapely.from_wkb(factory.create_multipolygon(a))
            except RuntimeError:
                return
            p = shape.representative_point()
            size = shape.area * 111320 * 110574 * float(np.cos(np.radians(p.y))) / 1e4
            add(t, p.x, p.y, round(size, 1))

    Reader().apply_file(path, locations=True)
    return rows


# Overture lists every registered business. Keep places people go to, and leave out trades and
# one-person practices, which are often somebody's home.
KEEP = {"shopping": "Shop", "food_and_drink": "Restaurant", "sports_and_recreation": "Recreation", "education": "School",
        "arts_and_entertainment": "Attraction", "cultural_and_historic": "Historic site", "lodging": "Hotel",
        "community_and_government": "Community service", "health_care": "Clinic"}
DROP = {"private_lodging", "sport_league", "sport_team", "personal_or_beauty_service", "historic_site", "spiritual_advising",
        "atm", "food_service", "vehicle_dealer", "public_utility"}
# Many people in these lines of work practise from home under their own name.
PRACTICE = {"behavioral_or_mental_health_clinic", "complementary_and_alternative_medicine", "physical_medicine_and_rehabilitation",
            "tutoring_service", "medical_service", "educational_service", "diagnostics_imaging_or_lab_service"}
TRADE = set("""clinic clinics centre center group associates services service svc health healthcare wellness physio physiotherapy
    chiropractic chiro counselling counseling psychology psychological psychotherapy therapy therapies therapeutic rehab
    rehabilitation acupuncture massage medical medicine dental laboratory laboratories lab labs imaging care homecare hospice
    learning tutoring academy school education centres sports sport performance integrated natural naturopathic osteopathy
    pharmacy studio society institute foundation house manor and""".split())
KINDS = {"hospital": "Hospital", "dental_clinic": "Dentist", "pharmacy_and_drug_store": "Pharmacy", "coffee_shop": "Café",
         "cafe": "Café", "bakery": "Bakery", "bar": "Bar", "pub": "Pub", "brewery": "Brewery", "winery": "Winery",
         "library": "Library", "museum": "Museum", "park": "Park", "beach": "Beach", "farm": "Farm", "marina": "Marina",
         "farmers_market": "Market", "shopping_mall": "Shopping centre", "food_and_beverage_store": "Groceries",
         "warehouse_club_store": "Groceries", "place_of_worship": "Place of worship", "christian_place_of_worship": "Place of worship",
         "religious_organization": "Place of worship", "college_university": "University", "preschool": "Preschool",
         "convenience_store": "Corner store", "gym": "Gym", "fitness_studio": "Gym", "golf_course": "Golf course",
         "movie_theater": "Cinema", "art_gallery": "Gallery", "campground": "Campground", "community_center": "Community centre",
         "animal_or_pet_service": "Pets", "airport": "Airport", "gas_station": "Gas station", "bank_or_credit_union": "Bank",
         "vision_or_eye_care_clinic": "Eye clinic", "playground": "Playground", "bed_and_breakfast": "Guest house",
         "garden": "Park", "government_office": "Government office", "non_alcoholic_beverage_venue": "Café",
         "elementary_school": "School", "tutoring_service": "Tutoring", "educational_service": "Learning centre", "recreational_trail_or_path": "Trail"}


# Towns that are also first names.
PLACE_WORDS = {"victoria", "sidney", "duncan", "richmond", "langley", "delta", "surrey", "vancouver", "granville", "newton", "seymour",
               "vaughan", "markham", "milton", "clarkson", "weston", "malton", "burlington", "ajax", "whitby", "newmarket", "georgina", "king", "york",
               "russell", "chelsea", "carleton", "gloucester", "ottawa", "wakefield", "lanark", "kent",
               "hamilton", "dundas", "oakville", "brampton", "caledon", "scarborough", "toronto", "ontario"}


# First names common in Quebec that the American census lacks, and words for one-person practices there.
GIVEN |= set("""josee genevieve mathieu maxime francois francoise benoit stephane sebastien frederic frederique veronique melanie valerie chantal
    genevieve guillaume jerome sylvain sylvie manon nathalie isabelle dominique pascale pascal luc lucie mylene marilyne maude annie karine eric
    alexandre helene gaetan gilles yves yvon normand rejean serge olivier etienne philippe jacinthe josiane julien celine carole lise line
    nadine noemie emilie amelie audrey marie jean pierre jacques michel andre claude guy denis alain daniel martin louis""".split())
TRADE |= set("clinique clinic centre dentaire sante pharmacie ecole garderie hopital medicale physiotherapie saint sainte st ste".split())


def someone(name):
    """Whether a listing goes by a person's own name, which often means it is their home."""
    if re.search(r"\bdr\b|\b(ph\.?d|m\.?d|n\.?d|m\.?sc|r\.? ?psych|r\.?m\.?t|r\.?c\.?c|r\.?ac|psychologist|acupuncturist|pathologist|psychologue|massoth[eé]rapeute|ost[eé]opathe|acupunct(eur|rice)|sexologue)\b", name, re.I):
        return True
    flat = unicodedata.normalize("NFD", name.lower())
    words = re.findall(r"[a-z]+", re.sub("[\u0300-\u036f'’]", "", flat))
    given = [w in GIVEN and w not in PLACE_WORDS for w in words]
    if any(first and second not in TRADE for first, second in zip(given, words[1:])):
        return True
    return not TRADE & set(words) and (any(given) or any(len(w) == 1 for w in words))


CITIES = "Victoria|Saanich|Sidney|Sooke|Langford|Brentwood Bay|Mill Bay|Cobble Hill|Shawnigan Lake|Cowichan Bay|Duncan|" \
         "Lake Cowichan|Crofton|Chemainus|Ladysmith|Nanaimo|Lantzville|(North |West )?Vancouver|Burnaby|Richmond|Surrey|Delta|Langley|" \
         "(Port )?Coquitlam|Port Moody|New Westminster|White Rock|" \
         "Maple Ridge|Pitt Meadows|Mission|Abbotsford|Chilliwack|Agassiz|Squamish|Whistler|Garibaldi Highlands|Brackendale|Britannia Beach|" \
         "Toronto|(North |East )?York|Scarborough|Etobicoke|Mississauga|Brampton|Caledon|Bolton|Vaughan|Woodbridge|Maple|Thornhill|Concord|" \
         "Richmond Hill|Markham|Unionville|Stouffville|Aurora|Newmarket|King City|Georgina|Keswick|Pickering|Ajax|Whitby|Oshawa|Bowmanville|" \
         "Uxbridge|Port Perry|Oakville|Burlington|Milton|Georgetown|Acton|Hamilton|Dundas|Ancaster|Stoney Creek|Waterdown|" \
         "Ottawa|Kanata|Nepean|Orl[eé]ans|Gloucester|Vanier|Stittsville|Manotick|Rockland|Embrun|Arnprior|Almonte|Carleton Place|Smiths Falls|Kemptville|" \
         "Renfrew|Pembroke|Hawkesbury|Gatineau|Hull|Aylmer|Buckingham|Chelsea|Cantley|Wakefield|Maniwaki"


def in_the_right_place(rows, pbf, region):
    """Leave out listings pinned more than 5 km from the street in their own address, or that belong to another region."""
    import osmium

    short = {"street": "st", "avenue": "ave", "road": "rd", "drive": "dr", "crescent": "cres", "boulevard": "blvd", "place": "pl",
             "highway": "hwy", "lane": "ln", "terrace": "terr", "parkway": "pkwy", "square": "sq",
             **{w: "" for w in ("n", "s", "e", "w", "north", "south", "east", "west")}}

    def plain(street):
        words = re.sub(r"[^a-z0-9 ]", "", street.lower()).split()
        return " ".join(filter(None, (short.get(w, w) for w in words)))

    streets = {}

    class Reader(osmium.SimpleHandler):
        def way(self, w):
            if "highway" in w.tags and "name" in w.tags:
                streets.setdefault(plain(w.tags["name"]), []).extend((n.lon, n.lat) for n in w.nodes if n.location.valid())

    Reader().apply_file(pbf, locations=True)

    others = set()
    for name in json.load(open("tools/regions.json")):
        path = f"data/{name}.businesses.json"
        if name != region and os.path.exists(path):
            others |= {(row[0], plain(row[5])) for row in json.load(open(path)) if len(row) > 5 and row[5]}

    def right(row):
        points = streets.get(plain(row[5]))
        if not points:
            return (row[0], plain(row[5])) not in others
        return min(((x - row[2]) * 74) ** 2 + ((y - row[3]) * 111) ** 2 for x, y in points) < 5 ** 2

    kept = [row for row in rows if not row[5] or right(row)]
    print("left out", len(rows) - len(kept), "in the wrong place")
    return kept


def from_overture(release, conf):
    import pyarrow.compute as pc
    import pyarrow.dataset as ds
    import pyarrow.fs as fs
    import shapely

    box = conf["bbox"]
    s3 = fs.S3FileSystem(anonymous=True, region="us-west-2", proxy_options=os.environ.get("HTTPS_PROXY"))
    data = ds.dataset(f"overturemaps-us-west-2/release/{release}/theme=places/type=place/", filesystem=s3)
    x, y = pc.field("bbox", "xmin"), pc.field("bbox", "ymin")
    table = data.to_table(filter=(x >= box[0]) & (x <= box[2]) & (y >= box[1]) & (y <= box[3]),
                          columns=["names", "geometry", "confidence", "basic_category", "taxonomy", "addresses", "operating_status", "websites"])
    rows = []
    for p in table.to_pylist():
        tree, sort = (p["taxonomy"] or {}).get("hierarchy") or [""], p["basic_category"] or ""
        kind = next((KINDS[k] for k in (sort, *reversed(tree)) if k in KINDS), KEEP.get(tree[0]))
        name = re.sub(r"\s+", " ", p["names"]["primary"] or "").strip()
        name = re.sub(r",? (BC|B\.C\.?|British Columbia|ON|Ont\.?|Ontario|QC|Qu[eé]bec)(,? Canada)?\.?$", "", name)
        name = re.sub(rf", ({CITIES})$", "", name)
        if not kind or DROP & {sort, *tree} or len(name) > 60 \
                or p["operating_status"] in ("permanently_closed", "temporarily_closed"):
            continue
        # The data is less sure of some real places. A website and a street number make up for that.
        line = (p["addresses"] or [{}])[0].get("freeform") or ""
        line = re.sub(r"^\s*(\d[\w-]*)\s*,\s*", r"\1 ", line).split(",")[0]  # "1100, rue Laurier" is how it is written in French
        sure = p["confidence"] or 0
        if sure < 0.5 or (sure < 0.7 and not (p["websites"] and re.search(r"\d", line))):
            continue
        if (sure < 0.7 or PRACTICE & {sort, *tree}) and someone(name):
            continue
        if re.search(r"cannabis|insurance|dispensary", name, re.I):
            kind = "Shop"
        # Some small clinics are filed as hospitals. The real ones have it in the name or are listed with full confidence.
        if kind == "Hospital" and "hospital" not in name.lower() and p["confidence"] < 0.99:
            kind = "Clinic"
        if re.match(r"dr\b", name, re.I):
            continue
        at = shapely.from_wkb(p["geometry"])
        if not inside(conf, at.x, at.y):
            continue
        street = re.sub(r"^\s*(?:(?:unit|suite|ste|#)\s*)?[\w-]*\d[\w-]*\s+", "", line, flags=re.I).split("#")[0]
        street = re.sub(r"(^|\s+)(unit|suite|ste)\b.*", "", street, flags=re.I).strip()
        rows.append([name, kind, round(at.x, 5), round(at.y, 5), 0, street if len(street) < 30 and re.search(r"[^\W\d_]{2}|^\d+(st|nd|rd|th)", street) else "", ""])
    return rows


if __name__ == "__main__":
    region, pbf = sys.argv[1:3]
    conf = json.load(open("tools/regions.json"))[region]
    write(f"data/{region}.places.json", from_osm(pbf, conf))
    if len(sys.argv) > 3:
        write(f"data/{region}.businesses.json", in_the_right_place(from_overture(sys.argv[3], conf), pbf, region))
