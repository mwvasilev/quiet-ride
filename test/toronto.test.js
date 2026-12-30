// Runs the ride finder on the GTA and Hamilton, which has a page and a map of its own. The places used here are public ones.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import * as net from '../js/graph.js';
import { findRides } from '../js/finder.js';
import { placeSearch } from '../js/places.js';
import { AREAS, areaPage } from '../tools/build_pages.mjs';

const file = (name) => new URL(`../${name}`, import.meta.url);
const raw = zlib.gunzipSync(fs.readFileSync(file('data/toronto.graph.gz')));
const g = net.decode(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
const read = (name) => JSON.parse(fs.readFileSync(file(`data/${name}`)));
const UNION = [-79.3806, 43.6453], HIGH_PARK = [-79.4637, 43.6465], BRICK_WORKS = [-79.3654, 43.6846], PORT_CREDIT = [-79.584, 43.551],
  ETOBICOKE = [-79.565, 43.6435], OAKVILLE = [-79.667, 43.443], HAMILTON = [-79.871, 43.272], WARDS = [-79.3555, 43.6285], HANLANS = [-79.3885, 43.6275],
  OSHAWA = [-78.863, 43.898], NEWMARKET = [-79.46, 44.053];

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

test('trips follow the lake and the valleys, without long detours', () => {
  assert.ok(on(ask({ start: UNION, end: [-79.4735, 43.6325] }), /Martin Goodman|Waterfront/) > 3000);
  assert.ok(on(ask({ start: [-79.352, 43.652], end: BRICK_WORKS }), /Don|Bayview/) > 2000);
  // Few quiet ways cross the highway between Etobicoke and the lake, so that one is long.
  for (const [start, end, most] of [[UNION, HIGH_PARK, 1.6], [ETOBICOKE, PORT_CREDIT, 1.9], [PORT_CREDIT, OAKVILLE, 1.7]]) {
    const [r] = ask({ start, end }).rides;
    assert.ok(r.metres < most * net.between(g, start, end), `${r.metres} m`);
    assert.ok(r.kinds[5] < 0.06 * r.metres, `${r.kinds[5]} of ${r.metres} m of busy road`);
  }
});

test('one ride can go from one city to the next, by the trails', () => {
  for (const [start, end] of [[UNION, HAMILTON], [UNION, OSHAWA], [UNION, NEWMARKET]]) assert.ok(ask({ start, end }).rides[0].metres < 1.85 * net.between(g, start, end));
});

test('loops from downtown and from the cities around it', () => {
  for (const start of [HIGH_PARK, PORT_CREDIT, HAMILTON]) {
    const [r] = ask({ start, km: 30 }).rides;
    assert.ok(Math.abs(r.metres / 30000 - 1) <= 0.121, `${r.metres} m`);
    assert.ok(r.kinds[5] < 0.05 * r.metres, `${r.kinds[5]} m of busy road`);
  }
});

test('the Toronto Islands have rides of their own, and the ferry is not taken for a road', () => {
  const { rides: [r] } = ask({ start: WARDS, end: HANLANS });
  assert.equal(r.kinds[5], 0);
  assert.equal(findRides(g, { bike: 'electric-trailer', start: UNION, end: WARDS }).problem, 'island');
});

test('the city’s traffic counts are used', () => {
  const [r] = ask({ start: HIGH_PARK, end: BRICK_WORKS }).rides;
  assert.ok(r.counted > 0.3 * r.road, `${r.counted} of ${r.road} m`);
});

test('the lake is water and the land is not', () => {
  const water = (at) => g.water[net.nearest(g, at).edge];
  assert.ok(water([-79.4, 43.70]) < 50);
  assert.ok(water([-79.4735, 43.6325]) > 200); // Humber Bay
});

test('addresses and places are found the way people write them', () => {
  const find = placeSearch([...read('toronto.places.json'), ...read('toronto.businesses.json')], read('toronto.addresses.json'));
  const first = (q) => find(q, UNION)[0]?.name || '';
  for (const q of ['100 queen st w', '100 Queen Street West, Toronto, ON', '100 queen west', '100 queen st w toronto ontario']) assert.equal(first(q), '100 Queen St W, Toronto', q);
  assert.match(first('180 borough dr scarborough'), /^180 Borough Dr, Scarborough/);
  assert.match(first('high park'), /^High Park/);
  assert.match(first('etobicoke'), /^Etobicoke/);
  assert.match(first('hamilton'), /^Hamilton$/);
  assert.match(first('brick works'), /Brick Works/);
});

test('the Toronto region has all its files', () => {
  const [region] = read('toronto.regions.json'), conf = JSON.parse(fs.readFileSync(file('tools/regions.json'))).toronto;
  assert.deepEqual([region.bbox, region.area], [conf.bbox, conf.area]);
  for (const key of ['graph', 'places', 'businesses', 'addresses']) assert.ok(fs.existsSync(file(region[key])), region[key]);
});

test('every area on the first screen has an up-to-date page of its own', () => {
  const front = fs.readFileSync(file('index.html'), 'utf8');
  const links = [...front.matchAll(/<a href="([\w-]+)\/" data-page="(\w+)" data-region="(\w+)">([^<]+)</g)].map(([, address, place, region, name]) => [address, place, region, name]);
  assert.deepEqual(links, Object.entries(AREAS).map(([address, { place, region, name }]) => [address, place, region, name]));
  for (const [address, area] of Object.entries(AREAS)) {
    assert.equal(fs.readFileSync(file(`${address}/index.html`), 'utf8'), areaPage(front, area), 'run node tools/build_pages.mjs');
    assert.ok(read(area.place === 'bc' ? 'regions.json' : `${area.place}.regions.json`).some((r) => r.id === area.region), area.region);
  }
});

test('the page checks every code file for a newer one before it starts', () => {
  const listed = [.../const code = \[(.*?)\]/.exec(fs.readFileSync(file('index.html'), 'utf8'))[1].matchAll(/'([^']+)'/g)].map(([, name]) => `${name}.js`);
  assert.deepEqual(listed.sort(), fs.readdirSync(file('js')).sort());
});
