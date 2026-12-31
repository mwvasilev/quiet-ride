// Runs the ride finder on Squamish and Whistler. The places used here are public ones.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import * as net from '../js/graph.js';
import { findRides } from '../js/finder.js';
import { placeSearch } from '../js/places.js';

const raw = zlib.gunzipSync(fs.readFileSync(new URL('../data/squamish.graph.gz', import.meta.url)));
const g = net.decode(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
const SQUAMISH = [-123.155, 49.701], BRACKENDALE = [-123.15, 49.765], WHISTLER = [-122.9535, 50.1155], CREEKSIDE = [-122.9905, 50.094], GREEN_LAKE = [-122.945, 50.15];

function ask(more, prefs) {
  const answer = findRides(g, { bike: 'electric-trailer', ...more, prefs });
  assert.ok(answer.rides?.length, `no rides: ${answer.problem}`);
  for (const r of answer.rides) {
    for (let i = 1; i < r.path.length; i++) assert.equal(net.headOf(answer.graph, r.path[i - 1]), net.tail(answer.graph, r.path[i]), 'gap in the ride');
    assert.equal(r.rough, 0, 'rough trail without asking');
  }
  return answer;
}
const highway = ({ graph, rides: [r] }) => r.path.filter((d) => net.isHighway(graph, d)).reduce((sum, d) => sum + net.metres(graph, d), 0);

test('both towns have trips and loops that stay off the highway', () => {
  for (const more of [{ start: SQUAMISH, end: BRACKENDALE }, { start: WHISTLER, end: CREEKSIDE }, { start: SQUAMISH, km: 15 }, { start: BRACKENDALE, km: 30 }, { start: WHISTLER, km: 15 }, { start: CREEKSIDE, km: 30 }]) {
    const answer = ask(more), [r] = answer.rides;
    assert.equal(highway(answer), 0);
    assert.ok(r.kinds[5] < 0.01 * r.metres, `${r.kinds[5]} m of busy road`);
    if (more.km) assert.ok(Math.abs(r.metres / more.km / 1000 - 1) <= 0.15, `${r.metres} m`);
  }
});

test('Whistler rides follow the Valley Trail, which is paved', () => {
  for (const end of [CREEKSIDE, GREEN_LAKE]) {
    const { rides: [r] } = ask({ start: WHISTLER, end }, { traffic: 2 });
    assert.ok(r.kinds[0] > 0.7 * r.metres, `${r.kinds[0]} of ${r.metres} m on a path`);
    assert.equal(r.gravel, 0);
  }
});

test('Squamish to Whistler needs the highway, so there is no way without busy roads', () => {
  assert.ok(highway(ask({ start: SQUAMISH, end: WHISTLER })) > 20000);
  assert.ok(!findRides(g, { start: SQUAMISH, end: WHISTLER, bike: 'electric-trailer', prefs: { traffic: 2 } }).rides?.length);
});

test('the search finds the towns, their places and their addresses', () => {
  const read = (name) => JSON.parse(fs.readFileSync(new URL(`../data/squamish.${name}.json`, import.meta.url)));
  const find = placeSearch([...read('places'), ...read('businesses')], read('addresses')), first = (q, near = SQUAMISH) => find(q, near)[0];
  for (const town of ['Squamish', 'Whistler']) assert.deepEqual([first(town).name, first(town).kind], [town, 'Town']);
  assert.match(first('lost lake', WHISTLER).name, /^Lost Lake/);
  assert.match(first('alice lake').name, /^Alice Lake/);
  assert.match(first('37955 second ave').name, /^37955 (Second|2(nd)?) Ave, Squamish/i);
  assert.match(first('4315 blackcomb way whistler').name, /^4315 Blackcomb Way, Whistler/);
});
