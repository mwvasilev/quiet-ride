// Rides in links, on the real map. The places used here are public ones.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import * as net from '../js/graph.js';
import { findRides, describe, BIKES } from '../js/finder.js';
import { cut, hidingPlace, toLink, readLink, fromLink } from '../js/link.js';

const raw = zlib.gunzipSync(fs.readFileSync(new URL('../data/victoria.graph.gz', import.meta.url)));
const g = net.decode(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
const PARK = [-123.364, 48.4125], SQUARE = [-123.3653, 48.4284], UVIC = [-123.3117, 48.4634], bike = 'electric-trailer', SECRET = [0.3, 0.7];
const plans = [{ minutes: 150 }, { end: UVIC }, { end: UVIC, back: true, stops: [SQUARE], minutes: 120 }].map((plan) => findRides(g, { start: PARK, bike, prefs: {}, ...plan }));
const place = (graph, v) => [graph.lon[v] / 1e5, graph.lat[v] / 1e5];

function share({ graph }, ride, hidden) {
  const from = net.tail(graph, ride.path[0]), to = net.headOf(graph, ride.path.at(-1)), part = cut(graph, ride.path, hidden, SECRET);
  const stops = ride.stops.map((s) => ({ name: 'Café “Ōtaki” 🍋', edges: s.edges - part.skipped }));
  return { from, to, path: part.path, link: toLink(g, graph, { region: 'victoria', bike, path: part.path, stops, loop: from === to, hidden,
    secret: [...(hidden.start ? [from] : []), ...(hidden.end ? [to] : [])] }) };
}

test('a link gives back the same ride, and is short enough for a message', () => {
  for (const plan of plans) for (const ride of plan.rides) for (const hide of [false, true]) {
    const { link, path } = share(plan, ride, { start: hide, end: hide }), data = readLink(link), back = fromLink(g, data);
    assert.ok(link.length < 400, `${link.length} letters`);
    assert.match(link, /^#ride=victoria\.electric-trailer\.[\w-]+[0-9a-z]$/);
    const [mine, theirs] = [describe(plan.graph, path, BIKES[bike]), describe(back.graph, back.path, BIKES[bike])];
    assert.ok(Math.abs(mine.metres - theirs.metres) < 5, `${mine.metres} became ${theirs.metres}`);
    mine.kinds.forEach((m, k) => assert.ok(Math.abs(m - theirs.kinds[k]) < 5, 'another mix of roads'));
    assert.ok(Math.abs(mine.seconds - theirs.seconds) < 10);
    assert.deepEqual(data.stops.map((s) => s.name), ride.stops.map(() => 'Café “Ōtaki” 🍋'));
  }
});

test('a start that is left out is nowhere in the link', () => {
  for (const plan of plans) for (const ride of plan.rides) {
    const { from, to, link } = share(plan, ride, { start: true, end: true }), { points } = readLink(link);
    for (const [hidden, end] of [[from, points[0]], [to, points.at(-1)]]) {
      const home = place(plan.graph, hidden), middle = hidingPlace(g, home, SECRET);
      assert.ok(net.between(g, home, end.map((v) => v / 1e5)) > 240, 'cut off too close to the start');
      assert.ok(net.between(g, home, middle) <= 354, 'the circle is not around the start');
      assert.ok(points.every((p) => net.between(g, home, p.map((v) => v / 1e5)) > 5), 'a point at the start');
    }
  }
});

test('every ride from one place is cut by the same circle, which is not centred on it', () => {
  const nudged = [PARK[0] + 0.00005, PARK[1] + 0.00005]; // a few metres of GPS error
  assert.deepEqual(hidingPlace(g, PARK, [0.31, 0.72]), hidingPlace(g, nudged, [0.31, 0.72]));
  const middles = Array.from({ length: 50 }, (_, i) => hidingPlace(g, PARK, [i / 50, ((i * 7) % 50) / 50]));
  assert.ok(new Set(middles.map(String)).size === 50, 'the same on every phone');
});

test('a very short ride can’t leave its start out', () => {
  const { graph, rides } = findRides(g, { start: PARK, end: SQUARE, bike, prefs: {} });
  assert.equal(cut(graph, rides[0].path, { start: true, end: true }, SECRET), null);
  assert.equal(cut(graph, rides[0].path, { start: false, end: false }, SECRET).path.length, rides[0].path.length);
});

test('a broken link is not opened', () => {
  const { link } = share(plans[0], plans[0].rides[0], { start: true, end: true });
  assert.ok(readLink(link));
  for (const bad of ['', '#', '#ride=', '#ride=victoria', link.slice(0, -1), link.slice(0, 90), link.replace(/.{3}$/, 'zzz'), `${link}.`, link.replace('victoria', 'toronto')]) assert.equal(readLink(bad), null, bad);
});
