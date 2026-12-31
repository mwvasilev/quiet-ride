# Lemon Squeezy

Plans easy bike rides on calm streets and trails, with a kid in tow or for a slow Sunday. Start where you are, then say
where to (or nowhere, for a loop), any stops on the way, how long (a time or a distance, or a range of either), and how much you mind traffic, hills and dull scenery. It shows up to three
rides with their trade-offs, and **Show others** brings three more that are plainly different. Start one and the map follows you, with the next turn shown and spoken. It can also save a GPX file, or share the ride with friends as a link.

It covers Vancouver Island from Victoria to Nanaimo, the Gulf Islands, Greater Vancouver out to Chilliwack, and Squamish and Whistler, BC: [mwvasilev.github.io/quiet-ride](https://mwvasilev.github.io/quiet-ride/).
Two other areas have a page and a map of their own: [Toronto, the rest of the GTA and Hamilton](https://lemonsqueezy.app/toronto/), and [Ottawa and Gatineau](https://lemonsqueezy.app/ottawa/) with the towns and rail trails around them.

It has two looks: lemon by day, and metal mode, which is the dark one. It follows the phone's setting, and tapping the logo changes it (on a wide screen, the button at the foot of the panel).

A new rider is asked where they want to ride, and the app remembers it. "How it works", at the foot of the panel or in the road types on a phone,
explains the app and why it was built, and has "Ride somewhere else" to change the area. Each area has a direct link, which skips the question: `/vancouver`, `/squamish-whistler`, `/vancouver-island`, `/toronto` and `/ottawa`.
The Gulf Islands have no button there: being on one, or searching for a place on one, opens them.

**It never calls a ride safe.** It says what is known about traffic, lanes, surface and hills, and what is estimated.

## Your location stays on your phone
No server plans the rides. The road map for your region downloads once and the ride is worked out on the phone, and so is the address search.
Your start is not logged or sent. It is in the GPX file, if you choose to save one, and in the link if you share the ride (see [Sharing a ride](#sharing-a-ride)). The ride you are on is kept on
the phone so that it survives the page reloading, and is deleted when you end it or arrive.
The last 30 rides it showed you are remembered on the phone too, so that another day brings different ones: only their length and a number for each
stretch, not a line or a place. Clearing the site's data in the browser forgets them.

Visits are counted with [GoatCounter](https://www.goatcounter.com). It is told which page was opened (the front page or an area's), the link that led to it and the
size of the screen, and sees the browser and IP address as any website does. It is never told your location, the places you search for or your rides.

## Sharing a ride
The share button on a ride makes a link that opens that ride, with its map, road types and directions, on a friend's phone. There is no server, so the link itself holds the ride: about
200 letters for 40 km. It goes after the `#`, which browsers don't send to the website or to GoatCounter. Anyone who has the link can see the ride.

The link holds the whole ride, from its real start, but not the start's name or address. A tick leaves out where the ride starts, and another where a one-way ride ends. The ride is then cut where it
leaves a circle of 600 m. The circle isn't centred on the start, and is the same one each time on one phone, so several shared rides don't point at the start either. The friend's ride begins
250 m to about 1 km away. The map shows what the link holds before it is sent. Stops are in the link, with their names.

The link holds a few points, and the shortest way between them is the ride (`js/link.js`). If the road map is rebuilt and that changes the ride, the app says so. Changing how the shortest way
is worked out would break the links people already have, so give a new way a new `VERSION`.

## Run it
No build step. `node tools/serve.mjs`, then open http://localhost:8080. (`python3 -m http.server` can't serve the map file.)
`npm test` checks the ride finder against the real map (Node 22 or newer, nothing to install).

| File | What it does |
|---|---|
| `js/finder.js` | Chooses rides. The costs, defaults, bike speeds and gravel limit are at the top of their sections |
| `js/graph.js` | Reads the road file |
| `js/worker.js` | Runs the finder off the main thread |
| `js/link.js` | Turns a ride into a link and back, and leaves out where it starts |
| `js/turns.js` | Works out the turns, and follows a rider along them |
| `js/ride.js`, `js/directions.js` | The riding screen, and the list of turns |
| `js/phone.js` | Location, voice and keeping the screen on. The only part of riding that an installed app would replace |
| `js/menu.js`, `js/stretch.js` | The menus on the start screen, and the slider with a handle that stretches into a range |
| `js/storm.js` | Thunder and lightning for a switch to metal mode |
| `js/map.js`, `js/app.js`, `css/app.css` | The map and the page |
| `js/place.js` | Which regions and which map each page has |
| `vancouver/`, `squamish-whistler/`, `vancouver-island/`, `toronto/`, `ottawa/` | A page for each area, for direct links, made from `index.html` by `node tools/build_pages.mjs`. Edit `index.html` and run that |
| `js/places.js`, `js/addr.js`, `js/search-worker.js` | Search, across every region and off the main thread; `addr.js` comes from [isitsoup](https://github.com/mwvasilev/isitsoup) |

GitHub Pages lets browsers keep files for ten minutes. So that an update never mixes old and new ones, the page asks whether its files have changed
before it starts the app. A new file in `js/` has to be added to the list at the foot of `index.html`, which a test checks.

## Regions
The app uses the region the phone is in, or the one where you put the start or the destination. Until it knows, it uses the last one.
Only that region's roads and places are downloaded at first: about 4 MB for Vancouver Island and 12 MB for Vancouver, plus the parts of the map you look at.
The search covers every region at once. The other regions' places are downloaded the first time someone taps From or To (about 1.5 MB for Vancouver Island, 5 MB for Vancouver).
**Colour roads** colours whichever region is on the screen, and downloads another region's roads the first time it is looked at (2 MB for Vancouver Island, 7 MB for Vancouver).
Rides stay within one region, and on one island within the Gulf Islands: ferries are not used.

One map (`data/map.pmtiles`) lies under all of them, from Port Angeles to Pemberton and from Nanaimo to Hope. Outside the regions it is only a map, with no rides.
Towns are named in order of how many shops and services are within a kilometre, so Sidney comes before Central Saanich and a hamlet waits until you zoom in.
Parks, lakes and beaches are named in order of size, neighbourhoods a few at a time with the best known first, and main streets before both.
A region is a box, or an area drawn inside its box where the box would take in a neighbour's roads.

| Region | Covers | Traffic counts |
|---|---|---|
| Southern Vancouver Island | Sooke and Victoria to Nanaimo and Lantzville, and inland to Lake Cowichan and Honeymoon Bay. Not Youbou, Port Renfrew or anything past Lantzville | Victoria and Saanich. Everywhere else traffic is estimated |
| Gulf Islands | Salt Spring, Galiano, Mayne, North and South Pender, Saturna, Thetis and Gabriola. Not the islands without a public ferry, nor Penelakut Island, which is the Penelakut Tribe's reserve | None, so all traffic is estimated |
| Greater Vancouver | West Vancouver and Tsawwassen to Chilliwack and Agassiz, on both sides of the Fraser. Not Bowen Island or Hope | None: the City of Vancouver's open data has count locations but not the counts, so all traffic there is estimated from the kind of road |
| Squamish and Whistler | Furry Creek and Britannia Beach to Squamish, Brackendale and Whistler, up to Emerald Estates. Not Lions Bay or Pemberton | None, so all traffic is estimated |

Between Squamish and Whistler the parts of the Sea to Sky Trail fit for a trailer don't join up in OpenStreetMap, so a ride from one to the other has about 30 km of Highway 99 in it,
and "No busy roads" finds no way. Lidar covers the towns and part of the valley, and the rest of the heights are from the 30 m model. Snow on the trails is not known to the app.

Inside the City of Vancouver, the bike lanes were checked against the city's own bikeways data (November 2026, used only as a check): 96% of its protected
lanes by length are a path or separated lane here, 99% of its painted lanes have at least a painted lane, and 99% of its local street bikeways are quiet or better.
Of the city's protected lanes that run along a street, 74% are shown as separated lanes and 18% as paths.

### Toronto
The page at `toronto/` is the same app with other files: `data/toronto.*`, listed in `data/toronto.regions.json`. It is one region, so a ride can go from
Hamilton to Oshawa. It covers the City of Toronto, Peel, York, Halton and Durham regions, and Hamilton. The Toronto Islands are in it, with rides of their own.
Its first download is about 14 MB of roads and parks, and 9 MB more for the search. Each page keeps its own last region and unfinished ride on the phone, and they share the other choices.
Someone whose phone is in the other page's area gets a link to it.

Traffic is counted inside the City of Toronto only: 10,777 counts since 2010. Everywhere else it is estimated from the kind of road. Of the counted roads there,
99 in 100 main roads are busy, and so are more than half of the collectors whatever their speed limit, so a collector nobody has counted is taken for a busy road
on this map. About 7 in 10 residential streets carry under 1,500 vehicles a day, and 1 in 20 over 4,000.

### Ottawa
The page at `ottawa/` works like Toronto's, with `data/ottawa.*`. It is one region on both sides of the river, so a ride can cross any bridge open to bikes. It is drawn to take in
the regional trails: west to Smiths Falls, Renfrew and Pembroke (Ottawa Valley and Algonquin trails), up the Quebec side to Waltham (Cycloparc PPJ), north to Wakefield and Maniwaki
(Voie Verte Chelsea, Véloroute des Draveurs), and east to Hawkesbury and the Quebec border (Prescott and Russell trail). Its first download is about 7 MB, and the search adds about 3 MB more.

Traffic is counted in Ottawa (2,489 city counts, 2022 to 2025), in Gatineau (3,116 city counts, 2016 to 2023) and on the roads Quebec's transport ministry looks after (yearly averages,
some of which the ministry works out from counts nearby). Elsewhere, and on most small streets, it is estimated from the kind of road. Ottawa's counts say that collectors signed 40 km/h are mostly
not busy, so there an uncounted one is taken for busy from 50 km/h up. The parkways in Gatineau Park are taken for busy roads all the time, though they are closed to cars on some mornings and all winter.
The Véloroute des Draveurs has 6 km north of Kazabazua that OpenStreetMap records as in very bad shape, so rides leave it there unless rough trails are on.
Winter closures of paths are not known to the app.

Streets in Quebec, and French ones in Ontario, are written as in French ("Rue Laurier"), and are found with or without the "rue". Hull, Aylmer and Buckingham are understood as Gatineau.

## How it decides
Each stretch of road is one of four kinds:

| Kind | Means |
|---|---|
| Away from cars | A path or trail, or a bike lane physically separated from traffic |
| Quiet street | Up to 1,500 vehicles a day |
| Some traffic | 1,500 to 4,000 |
| Busy road | Over 4,000 |

The results split these further by bike lane: path or trail, separated lane, painted lane (whatever the traffic beside it),
quiet street, some traffic, and busy with no lane. A path that OpenStreetMap draws beside a street
counts as a separated lane if it is for bikes only. One shared with people walking counts as a path.

Calm streets on a signed bike route cost a little less than the ones beside them, and back alleys cost more.

A highway (a trunk road, or any busy road signed 80 km/h or more) costs two and a half times what a busy street does, so a ride from Victoria to Duncan
takes the Sooke Hills and Cowichan Valley trails and not the Malahat. It is still offered when the other ways are much longer, unless busy roads are off.
Only the files for Southern Vancouver Island, Squamish and Whistler, Toronto and Ottawa have this so far; the others get it when they are next rebuilt.

"Colour roads" shows every road on the map by these kinds. It is drawn from the file the route finder already has, so it downloads nothing more.
Driveways, parking lots, rough trails and places to walk the bike are left out, and a lane in one direction only counts as a lane.

On the Gulf Islands other than Salt Spring, no road is taken for a busy one: a few hundred to a few thousand people live on each, too few for 4,000 vehicles
a day on one road. That is reasoning, not a count, and a ferry unloading makes a short rush.

Where nobody has counted, the kind comes from the road type in OpenStreetMap. Checked against the Victoria counts, that guess is
right for about 8 in 10 residential streets and 19 in 20 main roads, but only a little over half of collector roads.

A traffic count is used only for the same kind of road as where it was taken, up to 350 m along the street.
When no ride fits, `why()` in `js/finder.js` tries again with each road type that is off, and the page names what is missing with a button to allow it.

"No busy roads" still allows a painted bike lane (turn it off under Road types), a break of up to 40 m in a lane,
and up to 50 m along a busy road between two side streets, which is much like crossing it. These count as busy with no lane.

Trips show three ways where they exist: the nearby choices first, then the same choice with the streets already used made dearer.
Stops, up to eight, are visited in whichever order makes the best ride, so the rides on offer can take them in different orders.
On a round trip that can mean on the way out or on the way back. Ride times leave out the time spent at them.
Loops are found by trying a few dozen shapes and keeping the calmest, not by proving one is the best.
Gravel on a bike trail doesn't count toward the gravel limit, and the limit never moves a ride onto busy roads. "None" still means none.
Both kinds of gravel are always listed in the results.
A start or end cut off by busy roads moves to the closest street or path that connects, up to 400 m for the start and 1 km for the end or a stop.
Stairs, sidewalks and difficult mountain bike trails are never used. Turn restrictions are not checked.
Ride times come from typical weights and power, not from measured rides: a relaxed 17 km/h on the flat for a regular bike,
slower on gravel and uphill, with a little won back going down.
Where there is no lidar, as west of Shawnigan Lake, heights come from a 30 m model and hills there are rougher guesses.
Heights come from 4 m lidar squares, smoothed along each road or trail so that a bank beside it doesn't count as a hill.
Main roads and old railways are smoothed over longer stretches, because they are built without short steep ramps.

## Riding
Keep the page open: a web page gets no location once the phone is locked or you switch apps, so the screen stays on
while you ride. The map keeps your direction of travel or north at the top; at a stop, the phone's compass is used if you
allow it. Tap a stretch of the ride to see what kind of road it is, or open the directions
for every turn with the roads between them. If you leave the route it points the way back, but does not work out a new one.

## Rebuild the data, or add a region
Add the region to `tools/regions.json`, then:

    pip install osmium shapely scipy rasterio pyproj numpy
    python3 tools/build_places.py REGION extract.osm.pbf 2026-12-16.0   # search; the last part is an Overture Maps release, needs pyarrow
    python3 tools/fetch_dem.py REGION dem.tif
    python3 tools/build_region.py REGION extract.osm.pbf dem.tif
    python3 tools/mark_separated.py REGION extract.osm.pbf   # which paths are separated bike lanes
    python3 tools/build_addresses.py REGION NAR.zip   # street addresses, Canada only; needs pyarrow

and list it in `data/regions.json`. The map underneath is built once for all regions, from an extract a little larger than its box in `tools/regions.json`:

    python3 tools/build_region.py map extract.osm.pbf work
    tools/build_tiles.sh work        # needs tippecanoe 2.79

Toronto's own map is `toronto-map`, packed with `tools/build_tiles.sh work data/toronto.map.pmtiles`. Its traffic counts come from `tools/toronto_counts.py`,
and Lake Ontario, which no extract holds whole, from `tools/fetch_lakes.py`. Ottawa's map is `ottawa-map`, made the same way.

`--calibrate` compares the traffic guess with the counts. Counts and an address list are optional.

## Sources
| What | Source |
|---|---|
| Roads, trails, lanes, surfaces, places, map | © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL, extract of 21 December 2026. `data/*.graph.gz`, `*.places.json` and `*.pmtiles` are derived from it and available under the same licence |
| Shops and other businesses | [Overture Maps](https://docs.overturemaps.org/attribution) places, release 2026-12-16.0, in `data/*.businesses.json`: names, kinds, positions and streets, filtered and reworded here. Data from Meta, Microsoft and others (CDLA-Permissive-2.0), AllThePlaces (CC0) and Foursquare (© 2024 Foursquare Labs, Inc., [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0)). Trades, and practices that go by a person's own name, are left out, since many are run from home. `tools/given_names.txt`, from the 1990 United States census (public domain), helps to spot those |
| Heights | Natural Resources Canada, High Resolution Digital Elevation Model Mosaic. Contains information licensed under the Open Government Licence – Canada |
| Traffic counts | City of Victoria open data, and the District of Saanich 2023 weekday volume map, both by way of isitsoup. **The Saanich map is a PDF with no open licence stated, and Saanich has not been asked.** Victoria does not state its units; vehicles a day is a reading |
| Traffic counts, Toronto | City of Toronto, [Traffic Volumes - Midblock Vehicle Speed, Volume and Classification Counts](https://open.toronto.ca/dataset/traffic-volumes-midblock-vehicle-speed-volume-and-classification-counts/), December 2026. Contains information licensed under the Open Government Licence – Toronto |
| Traffic counts, Ottawa | City of Ottawa, [Transportation Midblock Volume](https://open.ottawa.ca/), 2022 to 2025. Contains information licensed under the Open Government Licence – City of Ottawa. Made with `tools/ottawa_counts.py` |
| Traffic counts, Gatineau | Ville de Gatineau, [Débits de circulation](https://www.donneesquebec.ca/recherche/dataset/debits-de-circulation), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changed: street names come from OpenStreetMap. Made with `tools/quebec_counts.py EXTRACT.osm.pbf` |
| Traffic, Quebec's numbered roads | Ministère des Transports et de la Mobilité durable du Québec, [Débit de circulation](https://www.donneesquebec.ca/recherche/dataset/debit-de-circulation), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changed: road sections are turned into points. Made with the same tool |
| Addresses | Adapted from Statistics Canada, National Address Register, December 2026. This does not constitute an endorsement by Statistics Canada of this product. Contains information licenced under the Open Government Licence – District of Saanich. The Greater Vancouver, Squamish and Whistler, Toronto and Ottawa lists are the register alone |

No Capital Regional District bike map data is used, because its terms don't allow it.

Code used: [MapLibre GL JS](https://maplibre.org) 6.23.1 and [PMTiles](https://github.com/protomaps/pmtiles) 4.5.0 (both BSD-3-Clause), Figtree and New Rocker (OFL-1.1). The Lemon Squeezy lettering is drawn from Bagel Fat One and New Rocker (OFL-1.1).
