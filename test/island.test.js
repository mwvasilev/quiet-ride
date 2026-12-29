// Runs the ride finder on Vancouver Island north of Victoria, from the Malahat to Nanaimo. The places used here are public ones.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import * as net from '../js/graph.js';
import { findRides } from '../js/finder.js';
import { placeSearch } from '../js/places.js';

const raw = zlib.gunzipSync(fs.readFileSync(new URL('../data/victoria.graph.gz', import.meta.url)));
const g = net.decode(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
const VICTORIA = [-123.3653, 48.4284], DUNCAN = [-123.708, 48.779], LAKE_COWICHAN = [-124.054, 48.826];
const TOWNS = { 'Mill Bay': [-123.553, 48.651], 'Shawnigan Lake': [-123.627, 48.652], Duncan: DUNCAN, 'Lake Cowichan': LAKE_COWICHAN,
  Chemainus: [-123.717, 48.925], Ladysmith: [-123.816, 48.994], Nanaimo: [-123.936, 49.165], Lantzville: [-124.07, 49.248] };

function ask(more, prefs) {
  const answer = findRides(g, { bike: 'electric-trailer', ...more, prefs });
  assert.ok(answer.rides?.length, `no rides: ${answer.problem}`);
  for (const r of answer.rides) {
    for (let i = 1; i < r.path.length; i++) assert.equal(net.headOf(answer.graph, r.path[i - 1]), net.tail(answer.graph, r.path[i]), 'gap in the ride');
    assert.equal(r.rough, 0, 'rough trail without asking');
  }
  return answer;
}
const sum = ({ graph, rides: [r] }, fits) => r.path.filter((d) => fits(graph, d)).reduce((all, d) => all + net.metres(graph, d), 0);
const on = (name) => (graph, d) => name.test(net.streetName(graph, d));

test('every town has a loop, and a way there from Victoria', () => {
  for (const [town, at] of Object.entries(TOWNS)) {
    const [loop] = ask({ start: at, km: 30 }).rides;
    assert.ok(Math.abs(loop.metres / 30000 - 1) <= 0.15, `${town}: ${loop.metres} m`);
    ask({ start: VICTORIA, end: at });
  }
});

test('Victoria to Duncan takes the trail over the hills, not the Malahat', () => {
  const trip = ask({ start: VICTORIA, end: DUNCAN });
  assert.ok(sum(trip, on(/Sooke Hills Wilderness Trail/)) > 4000);
  assert.ok(sum(trip, on(/Cowichan Valley Trail/)) > 20000);
  assert.ok(sum(trip, net.isHighway) < 500, `${sum(trip, net.isHighway)} m of highway`);
  assert.ok(trip.rides[0].metres < 80000);
});

test('Duncan to Lake Cowichan follows the old railway, nearly flat', () => {
  const trip = ask({ start: DUNCAN, end: LAKE_COWICHAN }), [r] = trip.rides;
  assert.ok(sum(trip, on(/Cowichan Valley Trail/)) > 0.7 * r.metres);
  assert.ok(r.kinds[5] < 0.02 * r.metres);
  assert.ok(r.up < 300, `${r.up} m up`);
});

test('the land is not taken for sea', () => {
  const water = (at) => g.water[net.nearest(g, at).edge];
  assert.ok(water([-123.97, 49.155]) < 50); // above downtown Nanaimo
  assert.ok(water([-123.9335, 49.1695]) > 200); // the Nanaimo harbourfront
});

test('the search finds the towns, their places and their addresses', () => {
  const read = (name) => JSON.parse(fs.readFileSync(new URL(`../data/victoria.${name}.json`, import.meta.url)));
  const find = placeSearch([...read('places'), ...read('businesses')], read('addresses')), first = (q) => find(q, VICTORIA)[0];
  for (const town of ['Duncan', 'Ladysmith', 'Nanaimo', 'Lake Cowichan', 'Mill Bay']) assert.deepEqual([first(town).name, first(town).kind], [town, 'Town']);
  assert.match(first('150 commercial st nanaimo').name, /^150 Commercial St, Nanaimo/);
  assert.match(first('9779 willow st chemainus').name, /^9779 Willow St, Chemainus/); // officially North Cowichan
  assert.match(first('kinsol trestle').name, /^Kinsol Trestle/);
  assert.match(first('transfer beach').name, /^Transfer Beach/);
});
