// Runs the ride finder on the real map. The places used here are public ones.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import * as net from '../js/graph.js';
import { network, findRides, moreRides, markOf, search, price, line, DEFAULTS, BIKES, GRAVEL_SHARE } from '../js/finder.js';
import { placeSearch, titleFor, titleBy } from '../js/places.js';
import { directions, withCalls, facing, follow, say, swing, roadsAlong, roadNear, measure } from '../js/turns.js';
import { legs } from '../js/directions.js';
import { toGpx } from '../js/gpx.js';

const raw = zlib.gunzipSync(fs.readFileSync(new URL('../data/victoria.graph.gz', import.meta.url)));
const g = net.decode(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
const PARK = [-123.364, 48.4125], SQUARE = [-123.3653, 48.4284], UVIC = [-123.3117, 48.4634], SIDNEY = [-123.394, 48.65];
const ask = (more, prefs) => findRides(g, { start: PARK, bike: 'electric-trailer', ...more, prefs });

const THETIS = [-123.46978, 48.46968]; // the lake's pin, which is out on the water

function check(answer, { loop = false } = {}) {
  assert.ok(answer.rides?.length, `no rides: ${answer.problem}`);
  for (const r of answer.rides) {
    for (let i = 1; i < r.path.length; i++) assert.equal(net.headOf(answer.graph, r.path[i - 1]), net.tail(answer.graph, r.path[i]), 'gap in the ride');
    for (const d of r.path) assert.ok(answer.graph.way[d >> 1] & (d & 1 ? 2 : 1), 'wrong way up a one-way street');
    if (loop) assert.equal(net.tail(answer.graph, r.path[0]), net.headOf(answer.graph, r.path.at(-1)), 'loop does not close');
    const { points } = line(answer.graph, r.path);
    const drawn = points.slice(1).reduce((sum, p, i) => sum + net.between(g, p, points[i]), 0);
    assert.ok(Math.abs(drawn / r.metres - 1) < 0.02, `drawn ${drawn} but measured ${r.metres}`);
    assert.ok(Math.abs(r.by.reduce((a, b) => a + b) - r.metres) < 1);
    assert.ok(Math.abs(r.kinds.reduce((a, b) => a + b) - r.metres) < 1, 'the mix of road types does not add up to the ride');
    assert.equal(r.rough, 0, 'rough trail without asking');
  }
  return answer.rides;
}

test('loops come back to the start at about the length asked for', () => {
  for (const minutes of [45, 150]) for (const r of check(ask({ minutes }), { loop: true })) assert.ok(Math.abs(r.seconds / 60 / minutes - 1) <= 0.121);
  for (const r of check(ask({ km: 40 }), { loop: true })) assert.ok(Math.abs(r.metres / 40000 - 1) <= 0.121);
});

test('the usual ride is mostly calm and does not repeat itself much', () => {
  const [best] = check(ask({ minutes: 150 }), { loop: true });
  assert.ok((best.by[0] + best.by[1]) / best.metres > 0.8);
  assert.ok(best.repeated / best.metres < 0.12);
});

// The longest unbroken stretch of busy road with no bike lane.
function bare(graph, path) {
  let now = 0, most = 0;
  for (const d of path) {
    now = net.calm(graph, d) === net.BUSY && net.bikeLane(graph, d) !== 1 ? now + net.metres(graph, d) : 0;
    most = Math.max(most, now);
  }
  return most;
}

test('no busy roads means none without a lane, apart from a few metres to cross', () => {
  for (const more of [{ km: 20 }, { start: SQUARE, end: UVIC }]) {
    const answer = ask(more, { traffic: 2 });
    for (const r of check(answer)) assert.ok(bare(answer.graph, r.path) <= 100);
  }
});

test('a short break in a bike lane does not cause a long detour', () => {
  const trip = { start: [-123.336, 48.446], end: [-123.3755, 48.4532] }; // Hillside to Uptown
  const [usual] = check(ask(trip)), [strict] = check(ask(trip, { traffic: 2 }));
  assert.ok(strict.metres < usual.metres * 1.35, `${strict.metres} against ${usual.metres}`);
});

test('a trip gives three ways to compare', () => {
  for (const traffic of [0, 1, 2]) assert.equal(check(ask({ start: SQUARE, end: UVIC }, { traffic })).length, 3);
});

test('road types that are off are never used', () => {
  for (const r of check(ask({ km: 25 }, { busy: false }), { loop: true })) assert.ok(r.by[net.BUSY] - r.busyLane < 0.02 * r.metres);
  for (const r of check(ask({ km: 25 }, { gravel: 0 }), { loop: true })) assert.equal(r.gravel + r.unknownPath, 0);
  const none = ask({ start: SQUARE, end: UVIC }, { some: false, lane: false, traffic: 2, gravel: 0 });
  if (!none.problem) for (const r of none.rides) { assert.equal(r.by[net.SOME] + r.busyLane, 0); assert.ok(bare(none.graph, r.path) <= 100); }
});

test('gravel stays under its share, or the answer says it could not', () => {
  for (const start of [PARK, [-123.4186, 48.4905]]) {
    const answer = ask({ start, km: 20 });
    if (!answer.tooMuchGravel) for (const r of check(answer, { loop: true })) assert.ok(r.loose / r.metres <= GRAVEL_SHARE);
  }
});

test('gravel never pushes a ride off a bike trail and onto a busy road', () => {
  // The Galloping Goose is gravel for most of the way to Sooke. The other way is the highway.
  const POTHOLES = [-123.71317, 48.4289], HILLSIDE = [-123.3365, 48.446];
  const answer = ask({ start: HILLSIDE, end: POTHOLES });
  const [r] = check(answer), goose = r.path.filter((d) => net.streetName(answer.graph, d) === 'Galloping Goose Regional Trail').reduce((sum, d) => sum + net.metres(answer.graph, d), 0);
  assert.ok(goose > 0.7 * r.metres, `${goose} of ${r.metres} m on the trail`);
  assert.ok(r.kinds[5] < 0.01 * r.metres, `${r.kinds[5]} m of busy road`);
  // Choosing no gravel is still up to the rider.
  for (const other of check(ask({ start: HILLSIDE, end: POTHOLES }, { gravel: 0 }))) assert.equal(other.gravel, 0);
});

test('gravel is always called out', () => {
  const [r] = check(ask({ start: UVIC, end: SIDNEY }, { gravel: 2 }));
  assert.ok(r.gravel > 500);
  const noted = r.notes.filter((n) => n.kind === 'gravel').reduce((sum, n) => sum + n.metres, 0);
  assert.ok(noted > 0.95 * r.gravel, `${noted} of ${r.gravel}`);
});

test('there and back, with and without a set time', () => {
  check(ask({ start: SQUARE, end: UVIC, back: true }), { loop: true });
  for (const r of check(ask({ start: SQUARE, end: UVIC, back: true, minutes: 120 }), { loop: true })) assert.ok(Math.abs(r.off) <= 0.121);
  for (const r of check(ask({ start: SQUARE, end: UVIC, minutes: 90 }))) assert.ok(Math.abs(r.off) <= 0.121);
});

test('says so when there is not enough time, or no way at all', () => {
  assert.equal(ask({ end: SIDNEY, minutes: 30 }).tooShort, true);
  assert.equal(ask({ end: PARK }).problem, 'same-place');
  assert.equal(ask({ start: [-123.25, 48.33], km: 10 }).problem, 'start-far');
});

test('hills cost a regular bike more time than an electric one', () => {
  const minutes = (bike) => ask({ start: SQUARE, end: UVIC, bike }).rides[0].seconds / 60;
  assert.ok(minutes('electric-trailer') < minutes('trailer'));
  assert.ok(BIKES.trailer.climb > BIKES['electric-trailer'].climb);
});

test('asking for flat gives less climbing', () => {
  const up = (hills) => ask({ start: SQUARE, end: UVIC }, { hills }).rides[0].up;
  assert.ok(up(2) <= up(0));
});

test('stops split a road without changing it, even two on one road', () => {
  const e = net.nearest(g, [-123.3, 48.46]).edge, middle = g.geomAt[e];
  const { graph, nodes } = net.withStops(g, [{ edge: e, index: middle, t: 0.7 }, { edge: e, index: middle, t: 0.2 }]);
  const pieces = graph.a.length - g.a.length;
  assert.equal(pieces, 3);
  assert.ok(Math.abs(graph.len.slice(g.a.length).reduce((a, b) => a + b) - g.len[e]) <= 2);
  assert.equal(graph.a[g.a.length], g.a[e]);
  assert.equal(graph.b[graph.b.length - 1], g.b[e]);
  assert.notEqual(nodes[0], nodes[1]);
  const { best } = search(graph, price(graph, { ...DEFAULTS, gravel: 2, rough: true }), nodes[1], nodes[0]);
  assert.ok(best[nodes[0]] < Infinity);
});

test('the map of road types has every kind, once each', () => {
  const { streets, rest } = network(g);
  assert.deepEqual(streets.map((f) => f.properties.level), [3]);
  assert.deepEqual(rest.map((f) => f.properties.level), [0, 1, 2, 4, 5]);
  for (const f of [...streets, ...rest]) assert.ok(f.geometry.coordinates.length > 50 && f.geometry.coordinates.every((l) => l.length > 1));
  assert.ok(JSON.stringify([streets, rest]).length < 8e6, 'small enough for a phone');
});

test('heights are believable', () => {
  const at = (p) => g.height[net.headOf(g, net.nearest(g, p).edge * 2)] / 10;
  assert.ok(at([-123.3703, 48.42]) < 15); // the Inner Harbour
  assert.ok(at([-123.325, 48.457]) > 80); // Mount Tolmie
  // Trains can't climb steep hills, so neither does an old railway.
  let length = 0, up = 0;
  for (let e = 0; e < g.a.length; e++) {
    if (net.streetName(g, e * 2) !== 'Galloping Goose Regional Trail') continue;
    length += net.metres(g, e * 2);
    up += net.climb(g, e * 2) + net.climb(g, e * 2 + 1);
    assert.ok(Math.max(net.steepest(g, e * 2), net.steepest(g, e * 2 + 1)) < 8, `${net.steepest(g, e * 2)}% on the Goose`);
  }
  assert.ok(up / length < 0.012, `${up} m up and down in ${length} m`);
});

const read = (name) => JSON.parse(fs.readFileSync(new URL(`../data/victoria.${name}.json`, import.meta.url)));

test('search forgives typing mistakes and finds everyday places', () => {
  const find = placeSearch([...read('places'), ...read('businesses')], read('addresses'));
  const first = (q) => find(q, PARK)[0]?.name || '';
  assert.match(first('queen alexandira hospital'), /^Queen Alexandra Centre/);
  assert.match(first('queen alex'), /^Queen Alexandra Centre/);
  assert.match(first('royal jubille'), /^Royal Jubilee Hospital/);
  assert.match(first('craigdaroch castle'), /^Craigdarroch Castle/);
  assert.match(first('uvic'), /^University of Victoria/);
  assert.match(first('17 mile'), /^17 Mile House/);
  assert.match(first('arbutus road'), /^Arbutus Rd/);
  assert.deepEqual(find('zzzzqq', PARK), []);
  assert.match(first('hillside physio'), /^Hillside Physiotherapy/);
  assert.ok(!read('businesses').some(([name]) => /^dr\b/i.test(name)), 'nobody is listed under their own name');
  const parks = find('sooke potholes regional', PARK).filter((p) => p.name === 'Sooke Potholes Regional Park');
  assert.equal(parks.length, 1);
  assert.ok(net.nearest(g, parks[0].at).distance < 300, 'a big park is pinned where people arrive');
  const red = find('red barn market', PARK).filter((p) => p.name === 'Red Barn Market');
  assert.equal(new Set(red.map((p) => p.kind)).size, red.length, 'branches are told apart by street');
});

test('search finds places and addresses', () => {
  const find = placeSearch(read('places'), read('addresses'));
  assert.match(find('willows be')[0].name, /Willows Beach/);
  assert.match(find('3 centennial')[0].name, /^3 Centennial Sq/);
  assert.deepEqual(find('zzzzqq'), []);
});

test('GPX is well formed and escaped', () => {
  const file = toGpx('A & <b>', [[-123.36, 48.41], [-123.35, 48.42]]);
  assert.match(file, /<trkpt lat="48.41000" lon="-123.36000"\/>/);
  assert.ok(!file.includes('<b>'));
});

test('a trail that is also mapped as a park is named once', () => {
  const ride = { trails: new Map([['Galloping Goose Regional Trail', 5000]]) }, spot = [-123.45, 48.45];
  const places = [['Galloping Goose Regional Trail', 'Park', ...spot, 40], ['Thetis Lake Park', 'Park', ...spot, 90]];
  assert.equal(titleFor(ride, [spot], places, { start: PARK, loop: true }), 'Loop by Galloping Goose trail and Thetis Lake Park');
});

// ------------------------------------------------------------------ riding

function planned(more) {
  const answer = ask(more), [r] = answer.rides, { points } = line(answer.graph, r.path);
  return { points, steps: directions(answer.graph, r.path, points) };
}
const east = (points, metres) => points.map(([x, y]) => [x + metres / g.kx, y]);

/** Rides along points at 5 m/s with a fix each second, and up to `noise` metres of GPS error. */
function* fixes(points, noise = 0) {
  let left = 0, wobble = 1;
  for (let i = 1; i < points.length; i++) {
    const [p, q] = [points[i - 1], points[i]], length = net.between(g, p, q);
    const heading = (Math.atan2((q[0] - p[0]) * g.kx, (q[1] - p[1]) * g.ky) * 180) / Math.PI;
    for (; left < length; left += 5) {
      const t = left / length;
      wobble = (wobble * 16807) % 2147483647;
      const x = (wobble / 2147483647 - 0.5) * 2 * noise;
      yield { at: [p[0] + t * (q[0] - p[0]) + x / g.kx, p[1] + t * (q[1] - p[1]) - x / g.ky], accuracy: 10, heading: (heading + 360) % 360, speed: 5 };
    }
    left -= length;
  }
}

test('directions name the turns of a known ride', () => {
  const { points, steps } = planned({ start: SQUARE, end: UVIC });
  assert.ok(steps.length > 8 && steps.length < 40, `${steps.length} steps`);
  steps.forEach((s, i) => assert.ok(s.index > (i ? steps[i - 1].index : 0) && s.index < points.length));
  assert.ok(steps.filter((s) => s.street || s.path).length > steps.length * 0.8);
  assert.equal(say({ turn: -90, street: 'Vancouver Street' }), 'Turn left onto Vancouver Street');
  assert.equal(say({ turn: 20, street: '', path: true }), 'Keep right onto the path');
  assert.equal(say({ turn: 180, street: 'Cook Street' }), 'Turn around');
  assert.equal(swing(350, 10), 20);
});

test('following a loop reaches every turn in order, with a wandering GPS', () => {
  const ride = planned({ km: 20 }), track = follow(ride), reached = [];
  let along = 0, now;
  for (const fix of fixes(ride.points, 8)) {
    now = track.update(fix);
    assert.ok(now.on && !now.backwards, `lost at ${now.along}`);
    assert.ok(now.along > along - 40 && now.along < along + 60, `jumped from ${along} to ${now.along}`);
    along = now.along;
    if (now.next && reached.at(-1) !== now.next.index) reached.push(now.next.index);
    if (now.done) break;
  }
  assert.ok(now.done && along > track.total - 25);
  assert.ok(new Set(reached).size >= ride.steps.length * 0.95, `${new Set(reached).size} of ${ride.steps.length}`);
});

test('there and back: the way home is not mistaken for the way out', () => {
  const out = planned({ start: SQUARE, end: UVIC }).points, ride = { points: [...out, ...out.slice(0, -1).reverse()], steps: [] };
  const track = follow(ride);
  let along = 0;
  for (const fix of fixes(ride.points, 4)) {
    const now = track.update(fix);
    assert.ok(Math.abs(now.along - along) < 60, `jumped from ${along} to ${now.along}`);
    along = now.along;
  }
  assert.ok(along > track.total - 25);
});

test('says when a rider is off the ride, going the wrong way, or joining it later on', () => {
  const ride = planned({ start: SQUARE, end: UVIC }), track = follow(ride);
  const early = ride.points.slice(0, 12), late = ride.points.slice(-60);
  let now;
  for (const fix of fixes(early)) now = track.update(fix);
  assert.ok(now.on);
  for (const fix of fixes(east(early, 3000))) now = track.update(fix);
  assert.ok(!now.on && now.started && now.distance > 100);
  for (const fix of fixes(late)) now = track.update(fix);
  assert.ok(now.on && now.along > track.total / 2);
  for (const fix of fixes([...late].reverse())) now = track.update(fix);
  assert.ok(now.backwards);
});

test('a set time makes a longer ride that still ends at the destination', () => {
  const near = (r, graph) => { const v = net.headOf(graph, r.path.at(-1)); return net.between(graph, [graph.lon[v] / 1e5, graph.lat[v] / 1e5], THETIS); };
  const direct = ask({ end: THETIS }), long = ask({ end: THETIS, minutes: 180 }), back = ask({ end: THETIS, minutes: 180, back: true });
  assert.ok(check(direct)[0].seconds < 75 * 60, 'the direct way wanders');
  assert.ok(direct.fromEnd > 400 && direct.fromEnd < 600);
  for (const r of check(long)) {
    assert.ok(Math.abs(r.seconds / 60 / 180 - 1) < 0.15, `${r.seconds / 60} min`);
    assert.ok(near(r, long.graph) < 600);
  }
  for (const r of check(back, { loop: true })) assert.ok(Math.abs(r.seconds / 60 / 180 - 1) < 0.15, `${r.seconds / 60} min there and back`);
});

test('a time that is too short says so and gives the direct ways', () => {
  const answer = ask({ end: THETIS, minutes: 30 });
  assert.equal(answer.tooShort, true);
  assert.ok(check(answer)[0].seconds > 30 * 60);
});

test('the rider faces the way they go, and a stop does not spin them', () => {
  const on = { on: true, course: 90 }, off = { on: false, course: 90 }, stopped = { speed: 0, heading: null };
  const face = facing();
  assert.equal(face(stopped, off, null), null);
  assert.equal(face(stopped, on, null), 90);
  assert.equal(face(stopped, on, 200), 200, 'before moving, the compass says');
  assert.equal(face(stopped, on, 203), 200, 'wobble');
  assert.equal(face({ speed: 5, heading: 100 }, on, 200), 90, 'along the ride');
  assert.equal(face({ speed: 5, heading: 180 }, on, 200), 180, 'a different way');
  assert.equal(face(stopped, on, 230), 180, 'a compass that is off is ignored at a stop');
  assert.equal(face(stopped, on, 250), 180);
  assert.equal(face(stopped, on, 300), 300, 'the phone was turned');
  assert.equal(face({ speed: 5, heading: 100 }, on, 300), 90);
});

test('the roads along a ride add up to its kinds of road, and so do its directions', () => {
  const answer = ask({ km: 20 }), [r] = answer.rides, { points } = line(answer.graph, r.path), at = measure(points);
  const roads = roadsAlong(answer.graph, r.path), ride = { points, roads, steps: directions(answer.graph, r.path, points) };
  assert.equal(roads[0].from, 0);
  assert.equal(roads.at(-1).to, points.length - 1);
  roads.forEach((road, i) => assert.ok(!i || road.from === roads[i - 1].to, 'gap'));
  const parts = legs(ride);
  assert.equal(parts.length, ride.steps.length + 1);
  r.kinds.forEach((metres, k) => {
    const along = roads.filter((x) => x.level === k).reduce((sum, x) => sum + at[x.to] - at[x.from], 0);
    assert.ok(Math.abs(along - metres) < 0.02 * r.metres, `kind ${k}: ${along} of ${metres}`);
    assert.ok(Math.abs(parts.reduce((sum, p) => sum + p.kinds[k], 0) - along) < 1);
  });
  const road = roads.find((x) => x.to - x.from > 3), found = roadNear(ride, points[road.from + 2], 0);
  assert.equal(found.road, road);
  assert.ok(found.distance < 1);
});

// ------------------------------------------------------------------ stops on the way

const WILLOWS = [-123.3045, 48.4365], GORGE = [-123.399, 48.447], OAK_BAY = [-123.316, 48.4265];

/** Every stop is reached, in the order the ride says. */
function calls(answer, count) {
  for (const r of answer.rides) {
    assert.deepEqual(r.stops.map((s) => s.i).sort(), [...Array(count).keys()]);
    r.stops.forEach((s, k) => assert.ok(!k || s.along > r.stops[k - 1].along));
  }
}

test('stops are visited in the order that suits the ride, not the order they were added', () => {
  const stops = [UVIC, WILLOWS, OAK_BAY], one = ask({ end: SIDNEY, stops });
  check(one);
  calls(one, 3);
  assert.equal(one.rides[0].stops.at(-1).i, 0, 'UVic is last on the way north');
  const other = ask({ end: SIDNEY, stops: [...stops].reverse() });
  assert.ok(Math.abs(other.rides[0].metres / one.rides[0].metres - 1) < 0.02);
  for (const [k, s] of one.rides[0].stops.entries()) {
    const { points } = line(one.graph, one.rides[0].path);
    assert.ok(net.between(g, points[s.index], stops[s.i]) < one.stopGaps[s.i] + 5, `stop ${k} is off the ride`);
  }
});

test('stops fit into loops and round trips of a set length', () => {
  for (const more of [{ minutes: 150 }, { km: 50 }, { minutes: 180, end: UVIC, back: true }]) {
    const answer = ask({ ...more, stops: [WILLOWS, GORGE] });
    assert.ok(!answer.tooShort);
    for (const r of check(answer, { loop: true })) assert.ok(Math.abs(more.km ? r.metres / 1000 / more.km - 1 : r.seconds / 60 / more.minutes - 1) < 0.15);
    calls(answer, 2);
  }
  const short = ask({ minutes: 20, stops: [WILLOWS, GORGE] });
  assert.ok(short.tooShort);
  check(short, { loop: true });
  calls(short, 2);
});

test('a stop that can’t be reached is named', () => {
  const sea = ask({ minutes: 60, stops: [WILLOWS, [-123.25, 48.38]] });
  assert.equal(sea.stop, 1);
  assert.equal(sea.problem, 'end-far');
  const prefs = { traffic: 2, busy: false, gravel: 0 }, trip = { start: [-123.3365, 48.446], end: UVIC, stops: [WILLOWS, [-123.71317, 48.4289]] };
  const barred = ask(trip, prefs);
  assert.equal(barred.problem, 'blocked');
  assert.equal(barred.stop, 1);
  for (const { change, needs } of barred.ways) {
    assert.ok(needs.length);
    check(ask(trip, { ...prefs, ...change }));
  }
});

test('stops are in the directions, and in the name of the ride', () => {
  const answer = ask({ stops: [WILLOWS, GORGE] }), [r] = answer.rides, { points } = line(answer.graph, r.path);
  const names = ['Willows Beach', 'the Gorge'], steps = withCalls(directions(answer.graph, r.path, points), points, r.stops.map((s) => ({ ...s, name: names[s.i] })));
  assert.deepEqual(steps.filter((s) => s.stop).map((s) => s.stop), r.stops.map((s) => names[s.i]));
  steps.forEach((s, i) => assert.ok(!i || s.index > steps[i - 1].index, 'two steps in one place'));
  assert.equal(say({ stop: 'Willows Beach', turn: 0, only: true }), 'Stop at Willows Beach');
  assert.equal(say({ stop: 'Willows Beach', turn: 180, street: '' }), 'Stop at Willows Beach, then turn around');
  assert.equal(titleBy(['A', 'B', 'A'], true), 'Loop by A and B');
  assert.equal(titleBy(['A', 'B', 'C', 'D', 'E'], false), 'By A, B, C and 2 more');
});

test('names what stands in the way, and allowing it makes a ride', () => {
  const HILLSIDE = [-123.3365, 48.446], POTHOLES = [-123.71317, 48.4289], prefs = { traffic: 2, busy: false, gravel: 0 };
  const answer = ask({ start: HILLSIDE, end: POTHOLES }, prefs);
  assert.equal(answer.problem, 'blocked');
  const gravel = answer.ways.find((w) => w.needs.some((n) => n.type === 'gravel'));
  assert.match(gravel.needs[0].street, /Galloping Goose/);
  assert.ok(gravel.needs[0].metres > 5000);
  for (const { change } of answer.ways) check(ask({ start: HILLSIDE, end: POTHOLES }, { ...prefs, ...change }));
  assert.ok(ask({ end: [-123.235, 48.424] }).distance > 1000); // an island with no road in the data
});

const share = (graph, p, q) => { // of the shorter ride, how much is in the other
  const edges = new Set(p.path.map((d) => d >> 1));
  return [...new Set(q.path.map((d) => d >> 1))].reduce((sum, e) => sum + (edges.has(e) ? graph.len[e] / 10 : 0), 0) / Math.min(p.metres - p.repeated, q.metres - q.repeated);
};

test('Show others brings rides that are plainly different, and as calm', () => {
  const next = moreRides(g, { start: PARK, bike: 'electric-trailer', minutes: 90, prefs: {} }), seen = [];
  for (let i = 0; i < 4; i++) {
    const answer = next();
    assert.ok(!answer.round);
    assert.equal(answer.rides.length, 3);
    for (const r of check(answer, { loop: true })) {
      if (i) assert.ok(seen.every((s) => share(answer.graph, s, r) <= 0.5), 'much the same as one shown before');
      assert.ok(r.kinds[5] / r.metres < 0.03);
      assert.ok(Math.abs(r.seconds / 5400 - 1) <= 0.121);
      seen.push(r);
    }
  }
});

test('another day keeps the best ride and changes the others', () => {
  const plan = { start: PARK, bike: 'electric-trailer', minutes: 90, prefs: {} }, first = moreRides(g, plan)();
  const known = first.rides.map((r) => ({ metres: r.metres, stretches: markOf(first.graph, r.path) }));
  assert.deepEqual(moreRides(g, plan)().rides.map((r) => r.path), first.rides.map((r) => r.path), 'the same plan on the same day');
  const later = moreRides(g, { ...plan, known })();
  assert.deepEqual(later.rides[0].path, first.rides[0].path);
  assert.equal(later.rides.length, 3);
  for (const r of later.rides.slice(1)) assert.ok(first.rides.every((s) => share(later.graph, s, r) <= 0.55));
});

test('when the good rides run out, the first ones come again', () => {
  const next = moreRides(g, { start: PARK, bike: 'electric-trailer', minutes: 20, prefs: { traffic: 2, gravel: 0 }, tries: 4 }), first = next();
  for (let i = 0; i < 40; i++) {
    const answer = next();
    assert.ok(answer.rides.length);
    if (answer.round) return assert.deepEqual(answer.rides.map((r) => r.path), first.rides.map((r) => r.path));
  }
  assert.fail('never came round');
});

test('a range gives rides of different lengths inside it', () => {
  for (const [plan, size] of [[{ minutes: [60, 180] }, (r) => r.seconds / 60], [{ km: [20, 50] }, (r) => r.metres / 1000]]) {
    const next = moreRides(g, { start: PARK, bike: 'electric-trailer', ...plan, prefs: {} }), [low, high] = Object.values(plan)[0];
    for (let i = 0; i < 2; i++) {
      const sizes = check(next(), { loop: true }).map(size);
      assert.equal(sizes.length, 3);
      assert.ok(sizes.every((s) => s >= low * 0.95 && s <= high * 1.05), `${sizes}`);
      if (!i) assert.ok(Math.max(...sizes) - Math.min(...sizes) > (high - low) / 3, `all much the same length: ${sizes}`);
    }
  }
});

test('a range that is too short for the way there gives the direct ways', () => {
  assert.ok(ask({ end: SIDNEY, minutes: [15, 45] }).tooShort);
  for (const r of check(ask({ end: UVIC, minutes: [60, 120] }))) assert.ok(r.seconds / 60 > 57 && r.seconds / 60 < 126);
});
