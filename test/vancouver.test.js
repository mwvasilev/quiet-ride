// Runs the ride finder on the Metro Vancouver map. The places used here are public ones.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import * as net from '../js/graph.js';
import { findRides, look, DEFAULTS } from '../js/finder.js';
import { placeSearch, searchAll } from '../js/places.js';

const raw = zlib.gunzipSync(fs.readFileSync(new URL('../data/vancouver.graph.gz', import.meta.url)));
const g = net.decode(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
const read = (name) => JSON.parse(fs.readFileSync(new URL(`../data/${name}`, import.meta.url)));
const SCIENCE_WORLD = [-123.1035, 49.2733], CITY_HALL = [-123.1139, 49.2609], UBC = [-123.2494, 49.2636], TROUT_LAKE = [-123.0625, 49.256],
  BURNABY_LAKE = [-122.942, 49.244], LAFARGE_LAKE = [-122.792, 49.286], LONSDALE_QUAY = [-123.083, 49.31], STEVESTON = [-123.183, 49.125];

function ask(more, prefs) {
  const answer = findRides(g, { bike: 'electric-trailer', ...more, prefs });
  assert.ok(answer.rides?.length, `no rides: ${answer.problem}`);
  for (const r of answer.rides) {
    for (let i = 1; i < r.path.length; i++) assert.equal(net.headOf(answer.graph, r.path[i - 1]), net.tail(answer.graph, r.path[i]), 'gap in the ride');
    assert.equal(r.rough, 0, 'rough trail without asking');
  }
  return answer;
}
const on = ({ graph, rides: [r] }, name) => r.path.filter((d) => name.test(net.streetName(graph, d))).reduce((sum, d) => sum + net.metres(graph, d), 0);

test('trips follow the well known bikeways without long detours', () => {
  const valley = ask({ start: TROUT_LAKE, end: BURNABY_LAKE });
  assert.ok(on(valley, /Central Valley Greenway/) > 5000);
  const spirit = ask({ start: LONSDALE_QUAY, end: [-123.15, 49.3245] });
  assert.ok(on(spirit, /Spirit Trail/) > 3000);
  for (const [start, end, most] of [[SCIENCE_WORLD, UBC, 1.4], [TROUT_LAKE, BURNABY_LAKE, 1.5], [CITY_HALL, STEVESTON, 1.7]]) {
    const [r] = ask({ start, end }).rides;
    assert.ok(r.metres < most * net.between(g, start, end), `${r.metres} m`);
    assert.ok(r.kinds[5] < 0.02 * r.metres, `${r.kinds[5]} m of busy road`);
  }
});

test('back alleys are not used in place of streets', () => {
  const { graph, rides: [r] } = ask({ start: SCIENCE_WORLD, end: UBC });
  assert.ok(r.path.filter((d) => net.isLink(graph, d)).reduce((sum, d) => sum + net.metres(graph, d), 0) < 0.05 * r.metres);
});

test('loops from the middle of town and from the suburbs', () => {
  for (const start of [CITY_HALL, STEVESTON, LONSDALE_QUAY]) {
    const [r] = ask({ start, km: 35 }).rides;
    assert.ok(Math.abs(r.metres / 35000 - 1) <= 0.121);
    assert.ok(r.kinds[5] < 0.03 * r.metres);
  }
});

test('a start on a one-way path that leads only to a busy road still finds a way', () => {
  ask({ start: LAFARGE_LAKE, end: [-122.76, 49.25] }, { traffic: 2 });
});

test('the land is not taken for sea', () => {
  const water = (at) => g.water[net.nearest(g, at).edge];
  assert.ok(water([-123.1, 49.24]) < 50); // Main Street and 33rd
  assert.ok(water([-123.1435, 49.2885]) > 200); // English Bay
});

test('Vancouver addresses are found however the direction is written', () => {
  const find = placeSearch([...read('vancouver.places.json'), ...read('vancouver.businesses.json')], read('vancouver.addresses.json'));
  const first = (q) => find(q, CITY_HALL)[0]?.name || '';
  for (const q of ['453 w 12th ave', '453 12th ave w', '453 West 12th Avenue, Vancouver, BC', '453 west twelfth']) assert.equal(first(q), '453 W 12th Ave, Vancouver', q);
  assert.match(first('13435 104 ave surrey'), /^13435 104 Ave, Surrey/);
  assert.match(first('13435 104th ave'), /^13435 104 Ave, Surrey/);
  assert.match(first('science world'), /^Science World/);
  assert.match(first('trout lake'), /^Trout Lake/);
});

test('every region has its files, and regions do not overlap', () => {
  const regions = read('regions.json');
  for (const r of regions) for (const key of ['graph', 'places', 'businesses', 'addresses']) assert.ok(fs.existsSync(new URL(`../${r[key]}`, import.meta.url)), r[key]);
  // Boxes may overlap where a region is an area drawn inside its box, but no spot may be in two regions.
  const inside = (r, lon, lat) => lon > r.bbox[0] && lon < r.bbox[2] && lat > r.bbox[1] && lat < r.bbox[3] && (!r.area || r.area.reduce((odd, [ax, ay], i) => {
    const [bx, by] = r.area[(i + 1) % r.area.length];
    return (ay > lat) !== (by > lat) && lon < ((bx - ax) * (lat - ay)) / (by - ay) + ax ? !odd : odd;
  }, false));
  const names = (lon, lat) => regions.filter((r) => inside(r, lon, lat)).map((r) => r.id);
  for (let lon = -124.3; lon < -121.5; lon += 0.0037) for (let lat = 48.2; lat < 49.5; lat += 0.0037) assert.ok(names(lon, lat).length < 2, `${lon}, ${lat} is in ${names(lon, lat)}`);
});

test('one search covers every region, closest first', () => {
  const all = ['victoria', 'vancouver'].map((r) => placeSearch([...read(`${r}.places.json`), ...read(`${r}.businesses.json`)], read(`${r}.addresses.json`)));
  const VICTORIA = [-123.365, 48.435], first = (q, near) => searchAll(all, q, near)[0];
  const is = (q, near, region, name) => { const row = first(q, near); assert.equal(row?.region, region, q); assert.match(row.name, name, q); };
  is('stanley park', VICTORIA, 1, /^Stanley Park$/);
  is('beacon hill park', CITY_HALL, 0, /^Beacon Hill Park$/);
  is('453 w 12th ave', VICTORIA, 1, /^453 W 12th Ave, Vancouver/);
  is('800 government st', CITY_HALL, 0, /^801 Government St, Victoria/); // no such number, and Burnaby's Government St has none close
  // The same word in both places means the closer one, unless a city is named.
  is('library', VICTORIA, 0, /Library/);
  is('library', CITY_HALL, 1, /Library/);
  is('library vancouver', VICTORIA, 1, /Library/);
  is('library victoria', CITY_HALL, 0, /Library/);
  // A city's own name is the city, not a shop called that.
  is('victoria', CITY_HALL, 0, /^Victoria$/);
  is('vancouver', VICTORIA, 1, /^Vancouver$/);
  is('mission bc', VICTORIA, 1, /^Mission$/);
  is('chilliwack', VICTORIA, 1, /^Chilliwack$/);
});

test('a wide gravel road that is also an easy bike route is not rough trail', () => {
  const { rides } = ask({ start: CITY_HALL, end: [-123.0592, 49.3888], bike: 'regular' }, { hills: 0, gravel: 2 }); // Mount Fromme
  assert.ok(rides[0].metres < 40000);
});

test('separated lanes drawn as paths of their own are called separated lanes, and shared paths are not', () => {
  const km = (g, name) => {
    const sum = [0, 0, 0, 0, 0, 0];
    for (let e = 0; e < g.a.length; e++) if (g.names[g.name[e]] === name && net.isTrail(g, e * 2)) sum[look(g, e * 2)] += g.len[e] / 1e4;
    return sum;
  };
  for (const street of ['Hornby Street', 'Richards Street', 'Union Street', 'Dunsmuir Viaduct']) {
    const [path, separated] = km(g, street);
    assert.ok(separated > 0.5 && separated > path * 4, `${street}: ${separated} km separated, ${path} km path`);
  }
  const file = zlib.gunzipSync(fs.readFileSync(new URL('../data/victoria.graph.gz', import.meta.url)));
  for (const [where, trail] of [[g, 'BC Parkway'], [net.decode(file.buffer.slice(file.byteOffset, file.byteOffset + file.length)), 'Galloping Goose Regional Trail']]) {
    const [path, separated] = km(where, trail);
    assert.ok(path > separated * 10, `${trail}: ${path} km path, ${separated} km separated`);
  }
});

test('the Fraser Valley is one map with Vancouver, and its bridges can be ridden', () => {
  const trip = (start, end) => {
    const { problem, rides } = findRides(g, { start, end, back: false, bike: 'electric-trailer', seed: 1, minutes: 0, km: 0, prefs: DEFAULTS });
    assert.equal(problem, undefined);
    return rides[0].metres / 1000;
  };
  const ABBOTSFORD = [-122.3125, 49.0455], CHILLIWACK = [-121.9514, 49.1675];
  assert.ok(trip(ABBOTSFORD, [-122.3096, 49.1337]) < 25); // over the Mission Bridge; the next one is 50 km away
  assert.ok(trip([-122.579, 49.169], [-122.599, 49.219]) < 25); // Fort Langley to Maple Ridge, over the Golden Ears Bridge
  assert.ok(trip(CHILLIWACK, [-121.763, 49.2384]) < 35); // Agassiz
  assert.ok(trip(CITY_HALL, CHILLIWACK) < 150);
});
