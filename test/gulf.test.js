// Runs the ride finder on the Gulf Islands, where each island has roads of its own. The places used here are public ones.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import * as net from '../js/graph.js';
import { findRides } from '../js/finder.js';
import { placeSearch } from '../js/places.js';

const raw = zlib.gunzipSync(fs.readFileSync(new URL('../data/gulf.graph.gz', import.meta.url)));
const g = net.decode(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
const read = (name) => JSON.parse(fs.readFileSync(new URL(`../data/${name}`, import.meta.url)));
const places = placeSearch([...read('gulf.places.json'), ...read('gulf.businesses.json')], read('gulf.addresses.json'));
const find = (more, prefs) => findRides(g, { bike: 'electric-trailer', ...more, prefs });
// The ferry landing on each island, and somewhere to ride to from it.
const TRIPS = {
  'Salt Spring': [[-123.4513, 48.7695], [-123.4997, 48.8545]],
  Galiano: [[-123.3155, 48.8772], [-123.3553, 48.8795]],
  Mayne: [[-123.3010, 48.8437], [-123.2755, 48.8455]],
  Pender: [[-123.3235, 48.8053], [-123.2790, 48.7700]],
  Saturna: [[-123.2005, 48.7985], [-123.0600, 48.7825]],
  Thetis: [[-123.6660, 48.9790], [-123.6780, 48.9960]],
  Gabriola: [[-123.8590, 49.1775], [-123.7010, 49.1510]],
};

test('there is a way from the ferry, and a loop, on every island', () => {
  for (const [island, [start, end]] of Object.entries(TRIPS)) {
    for (const more of [{ start, end }, { start, km: 8 }]) {
      const answer = find(more);
      assert.ok(answer.rides?.length, `${island}: ${answer.problem}`);
      for (const { path, rough } of answer.rides) {
        for (let i = 1; i < path.length; i++) assert.equal(net.headOf(answer.graph, path[i - 1]), net.tail(answer.graph, path[i]), 'gap in the ride');
        assert.equal(rough, 0, 'rough trail without asking');
      }
    }
  }
});

test('a trip to another island says that the water is in the way', () => {
  assert.equal(find({ start: TRIPS.Mayne[0], end: TRIPS.Galiano[1] }).problem, 'island');
  const stopped = find({ start: TRIPS.Mayne[0], end: TRIPS.Mayne[1], stops: [TRIPS.Mayne[1], TRIPS.Galiano[1]] });
  assert.deepEqual([stopped.problem, stopped.stop], ['island', 1]);
});

test('only Salt Spring has roads taken for busy ones', () => {
  for (const [island, [start]] of Object.entries(TRIPS)) {
    const { rides: [r] } = find({ start, km: 12 }, { traffic: 0, hills: 0, scenic: 0 });
    if (island !== 'Salt Spring') assert.equal(r.by[net.BUSY], 0, island);
  }
});

test('roads climb where the island does', () => {
  const { rides: [r] } = find({ start: TRIPS['Salt Spring'][0], end: TRIPS['Salt Spring'][1] });
  assert.ok(r.up > 80 && r.up < 500, `${r.up} m`);
});

test('the search finds places and addresses on the islands', () => {
  const first = (q) => places(q, [-123.5, 48.85])[0]?.name;
  assert.match(first('ganges'), /Ganges/);
  assert.match(first('ruckle'), /Ruckle/);
  assert.match(first('montague harbour'), /Montague Harbour/);
});
