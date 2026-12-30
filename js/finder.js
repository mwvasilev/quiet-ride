// Finds rides. Everything here runs on the phone; nothing about the ride is sent anywhere.
import {
  AWAY, QUIET, SOME, BUSY, SIGNAL, CROSS_MARKED, CROSS_BARE, CYCLE_GATE, LANE_GAP, HOP, PAVED, GRAVEL, ROUGH, UNKNOWN,
  tail, headOf, metres, climb, steep, steepest, calm, bikeLane, surface, canRide, isWalk, isBeside, isHighway, isLink, isHeavy, isPath, isTrail, isRoute, isSeparated,
  streetName, shape, between, nearest, withStops,
} from './graph.js';

// ------------------------------------------------------------------ what each choice costs
//
// A cost of 2 means "one metre here feels like two". Traffic, hills and scenery are 0, 1 or 2, from "don't mind"
// to "matters most". Road types are allowed or not:
//   some     streets with some traffic
//   lane     busy roads with a painted bike lane
//   busy     busy roads with no bike lane; never when traffic is 2, apart from the short bits in graph.js
//   rough    dirt, single track and rough forest roads
//   gravel   0 none, 1 bike trails, and loose gravel for GRAVEL_SHARE of a ride at most, 2 any amount

export const DEFAULTS = { traffic: 1, hills: 1, scenic: 1, some: true, lane: true, busy: true, gravel: 1, rough: false };
export const GRAVEL_SHARE = 0.25;

const TRAFFIC = [
  { [AWAY]: 1, [QUIET]: 1.03, [SOME]: 1.25, [BUSY]: 2, lane: 0.5, crossMarked: 15, crossBare: 40 },
  { [AWAY]: 1, [QUIET]: 1.12, [SOME]: 2, [BUSY]: 7, lane: 0.25, crossMarked: 40, crossBare: 130 },
  { [AWAY]: 1, [QUIET]: 1.12, [SOME]: 2.4, [BUSY]: 7, lane: 0.25, crossMarked: 40, crossBare: 150 },
];
const HIGHWAY = [1.5, 2.5, 2.5]; // times dearer than a busy street, so that a hilly trail beats an easy highway
const HILLS = [{ up: 4, steep: 0.2 }, { up: 25, steep: 2.5 }, { up: 60, steep: 7 }];
const SCENIC = [0, 0.4, 1.1];
const GRAVEL_COST = [Infinity, 1.3, 1.05], TRAIL_GRAVEL_COST = 1.05;
const NARROW_GATE = 150;
const SIGNED = 0.92; // a calm street on a signed bike route is a little nicer than its neighbours: speed bumps, fewer cars, better crossings
const HOP_COST = 150; // each one, so that a ride never strings them together along a busy road

/** Gravel that counts towards the limit. A rail trail like the Galloping Goose does not: it is what these rides are for. */
const isLoose = (g, d) => surface(g, d) === GRAVEL && !isTrail(g, d);

const bareBusy = (prefs) => prefs.busy && prefs.traffic < 2;

/** Is this directed edge one of the road types the rider has said yes to? */
export function allowed(g, d, prefs) {
  const kind = surface(g, d), level = calm(g, d);
  if (kind === ROUGH && !prefs.rough) return false;
  if (kind === GRAVEL && !prefs.gravel) return false;
  if (kind === UNKNOWN && !prefs.gravel && isPath(g, d)) return false; // it may well be gravel
  if (level === SOME && !prefs.some) return false;
  if (level === BUSY) {
    if (bikeLane(g, d) === 1) return prefs.lane;
    return bareBusy(prefs) || g.gap[d >> 1] === HOP || (prefs.lane && g.gap[d >> 1] === LANE_GAP);
  }
  return true;
}

/** Cost of every directed edge for a set of choices. */
export function price(g, prefs) {
  const t = TRAFFIC[prefs.traffic], h = HILLS[prefs.hills], s = SCENIC[prefs.scenic];
  const cost = new Float64Array(g.a.length * 2);
  for (let d = 0; d < cost.length; d++) {
    if (!allowed(g, d, prefs)) { cost[d] = Infinity; continue; }
    let each = t[calm(g, d)];
    if (isHighway(g, d) && calm(g, d) === BUSY) each *= HIGHWAY[prefs.traffic];
    if (bikeLane(g, d) === 1 && each > 1.2) each = 1 + (each - 1) * t.lane;
    if (isRoute(g, d) && (calm(g, d) === QUIET || calm(g, d) === SOME)) each *= SIGNED;
    if (isBeside(g, d)) each += 0.12;
    const kind = surface(g, d);
    if (kind === GRAVEL && isTrail(g, d)) each *= TRAIL_GRAVEL_COST;
    else if (kind === GRAVEL) each *= prefs.gravelCost || GRAVEL_COST[prefs.gravel];
    else if (kind === ROUGH) each *= 1.5;
    else if (kind === UNKNOWN && isPath(g, d)) each *= 1.15;
    each *= 1 + s * (1 - g.scenic[d >> 1] / 255);
    if (isWalk(g, d)) each *= 6;
    if (isLink(g, d)) each *= 1.5;
    const hop = g.gap[d >> 1] === HOP && !bareBusy(prefs) && !bikeLane(g, d) ? HOP_COST : 0;
    cost[d] = hop + metres(g, d) * each + climb(g, d) * h.up + steep(g, d) * h.steep * (steepest(g, d) / 7) ** 2;
  }
  return { cost, crossMarked: t.crossMarked, crossBare: t.crossBare };
}

// ------------------------------------------------------------------ shortest path

export class Heap {
  constructor() { this.keys = []; this.values = []; }
  push(key, value) {
    const { keys, values } = this;
    let i = keys.length;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (keys[up] <= key) break;
      keys[i] = keys[up];
      values[i] = values[up];
      i = up;
    }
    keys[i] = key;
    values[i] = value;
  }
  pop() {
    const { keys, values } = this, top = values[0], key = keys.pop(), value = values.pop(), n = keys.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= n) break;
        if (c + 1 < n && keys[c + 1] < keys[c]) c++;
        if (keys[c] >= key) break;
        keys[i] = keys[c];
        values[i] = values[c];
        i = c;
      }
      keys[i] = key;
      values[i] = value;
    }
    return top;
  }
}

/** Extra cost of passing through a node from one edge to the next. */
function passing(g, prices, before, after) {
  const node = tail(g, after), flags = g.flags[node];
  if (!flags) return 0;
  let extra = flags & CYCLE_GATE ? NARROW_GATE : 0;
  if (flags & SIGNAL) return extra + 12;
  if (flags & (CROSS_MARKED | CROSS_BARE) && !isHeavy(g, before) && !isHeavy(g, after)) {
    extra += flags & CROSS_MARKED ? prices.crossMarked : prices.crossBare;
  }
  return extra;
}

/**
 * Cheapest way from one node, to `to` or, if that is left out, to everywhere.
 * `used` maps an edge to how many times dearer it has become, so a ride does not double back on itself.
 */
export function search(g, prices, from, to = -1, used = null) {
  const n = g.lon.length, best = new Float64Array(n).fill(Infinity), via = new Int32Array(n).fill(-1);
  const closed = new Uint8Array(n), heap = new Heap();
  const { lon, lat } = g, sx = g.kx / 1e5, sy = g.ky / 1e5;
  // Every metre costs at least 1, so straight-line distance never overstates what is left (0.99 covers rounding).
  const left = (v) => {
    if (to < 0) return 0;
    const x = (lon[v] - lon[to]) * sx, y = (lat[v] - lat[to]) * sy;
    return 0.99 * Math.sqrt(x * x + y * y);
  };
  best[from] = 0;
  heap.push(left(from), from);
  while (heap.keys.length) {
    const v = heap.pop();
    if (closed[v]) continue;
    closed[v] = 1;
    if (v === to) break;
    for (let i = g.start[v]; i < g.start[v + 1]; i++) {
      const d = g.leaving[i], w = headOf(g, d);
      if (closed[w]) continue;
      let step = prices.cost[d];
      if (step === Infinity) continue;
      if (used) step *= used.get(d >> 1) || 1;
      if (via[v] >= 0) step += passing(g, prices, via[v], d);
      if (best[v] + step < best[w]) {
        best[w] = best[v] + step;
        via[w] = d;
        heap.push(best[w] + left(w), w);
      }
    }
  }
  return { best, via };
}

function trace(g, via, from, to) {
  const path = [];
  for (let v = to; v !== from;) {
    const d = via[v];
    if (d < 0) return null;
    path.push(d);
    v = tail(g, d);
  }
  return path.reverse();
}

const route = (g, prices, from, to, used) => (from === to ? [] : trace(g, search(g, prices, from, to, used).via, from, to));

/** Go through several nodes in turn, avoiding streets already ridden. */
function chain(g, prices, stops, repeat = 3, dearer = null) {
  const used = new Map(dearer), path = [];
  for (let i = 1; i < stops.length; i++) {
    const leg = route(g, prices, stops[i - 1], stops[i], used);
    if (!leg) return null;
    for (const d of leg) used.set(d >> 1, repeat * (dearer?.get(d >> 1) || 1));
    path.push(...leg);
  }
  return path;
}

/** Remove there-and-back stubs, except at the nodes in `keep` (the destination and the stops). */
function trim(g, path, keep) {
  const out = [];
  for (const d of path) {
    if (out.length && out[out.length - 1] === (d ^ 1) && !keep.has(tail(g, d))) out.pop();
    else out.push(d);
  }
  return withoutKnots(g, out, keep);
}

const KNOT = 1200;

/** Cut out little circles: places where the ride comes back to the same corner within KNOT metres. */
function withoutKnots(g, path, keep) {
  const out = [];
  for (const d of path) {
    out.push(d);
    let i = out.length - 1, length = 0;
    const here = headOf(g, d);
    for (; i > 0; i--) {
      length += metres(g, out[i]);
      if (length > KNOT || keep.has(headOf(g, out[i - 1]))) break;
      if (tail(g, out[i]) === here) {
        out.length = i;
        break;
      }
    }
  }
  return out;
}

/**
 * The cheapest orders to visit some nodes in, best first: up to three, each a list of nodes with `from` and `to` at its ends.
 * Returns { orders }, or { lost } with the place in `stops` of one that can't be reached.
 */
export function visits(g, prices, from, stops, to) {
  const all = [from, ...stops], last = stops.length;
  const cost = all.map((v) => { const { best } = search(g, prices, v); return [...stops.map((w) => best[w]), best[to]]; });
  const lost = stops.findIndex((_, i) => cost[0][i] === Infinity || cost[i + 1][last] === Infinity);
  if (lost >= 0) return { lost };
  const WORTH = 1.25; // how much dearer another order may be
  let orders = [];
  const order = [], left = new Set(stops.keys());
  const go = (at, sum) => {
    if (sum > WORTH * (orders[0]?.sum ?? Infinity) || sum >= (orders[7]?.sum ?? Infinity)) return;
    if (!left.size) {
      const total = sum + cost[at][last];
      if (total === Infinity) return;
      orders = [...orders, { sum: total, order: [...order] }].sort((p, q) => p.sum - q.sum).slice(0, 8);
      return;
    }
    for (const i of [...left].sort((p, q) => cost[at][p] - cost[at][q])) {
      left.delete(i);
      order.push(i);
      go(i + 1, sum + cost[at][i]);
      order.pop();
      left.add(i);
    }
  };
  go(0, 0);
  // The same loop the other way round is not another idea.
  const seen = new Set(), chosen = [];
  for (const { sum, order: o } of orders) {
    if (chosen.length === 3 || sum > WORTH * orders[0].sum || (from === to && seen.has([...o].reverse().join()))) continue;
    seen.add(o.join());
    chosen.push([from, ...o.map((i) => stops[i]), to]);
  }
  return { orders: chosen };
}

// ------------------------------------------------------------------ describing a ride

/**
 * Speed on the flat in km/h, extra seconds for each metre climbed, and seconds won back for each metre down. Worked out from
 * typical weights and power (an easy rider on the flat pushes about a third harder uphill), not measured on real rides.
 */
export const BIKES = {
  'electric-trailer': { name: 'Electric bike with a trailer', short: 'E-bike + trailer', speed: 19, climb: 2, drop: 1.5 },
  electric: { name: 'Electric bike', short: 'E-bike', speed: 22, climb: 1.5, drop: 1 },
  trailer: { name: 'Regular bike with a trailer', short: 'Bike + trailer', speed: 14, climb: 10, drop: 4 },
  regular: { name: 'Regular bike', short: 'Regular bike', speed: 17, climb: 7, drop: 3 },
  kid: { name: 'Kid riding along', short: 'Kid riding too', speed: 10, climb: 10, drop: 4 },
};
const MOST_WON = 0.3; // of the time on the flat, since nobody lets a trailer run down a steep hill
const WALK_SPEED = 1.1; // metres a second pushing the bike
const SIGNAL_SECONDS = 5, CROSSING_SECONDS = 8; // a junction with lights is often two or three signal points

/** Does going from one edge to the next mean crossing a busy road without lights? */
function crosses(g, before, after) {
  const flags = g.flags[tail(g, after)];
  return !(flags & SIGNAL) && !!(flags & (CROSS_MARKED | CROSS_BARE)) && !isHeavy(g, before) && !isHeavy(g, after);
}

/** Seconds for the edge at position i of a path, on this bike, with the wait to get onto it. */
function seconds(g, path, i, bike) {
  const d = path[i], kind = surface(g, d);
  const pace = isWalk(g, d) ? WALK_SPEED : (bike.speed / 3.6) * (isLoose(g, d) ? 0.88 : kind === GRAVEL ? 0.94 : kind === ROUGH ? 0.7 : 1);
  const flat = metres(g, d) / pace, won = isWalk(g, d) ? 0 : Math.min(climb(g, d ^ 1) * bike.drop, flat * MOST_WON);
  const wait = !i ? 0 : g.flags[tail(g, d)] & SIGNAL ? SIGNAL_SECONDS : crosses(g, path[i - 1], d) ? CROSSING_SECONDS : 0;
  return flat + climb(g, d) * bike.climb - won + wait;
}

/** Stretches of one kind along a ride, joined across gaps shorter than `gap` metres. */
function stretches(g, path, test, { gap, least, start }) {
  const out = [];
  let now = null, along = 0;
  for (const d of path) {
    const m = metres(g, d);
    if (test(d)) {
      const same = now && along - now.to <= gap && (!start || start(d, now));
      if (!same) out.push(now = { from: along, metres: 0, street: '', points: [], ids: [] });
      now.metres += m;
      now.to = along + m;
      now.ids.push(d);
      now.street = now.street || streetName(g, d);
      now.points.push(...shape(g, d));
    }
    along += m;
  }
  return out.filter((x) => x.metres >= least);
}

export function describe(g, path, bike) {
  const r = { path, metres: 0, seconds: 0, up: 0, steep: 0, by: [0, 0, 0, 0], kinds: [0, 0, 0, 0, 0, 0], busyLane: 0, protectedLane: 0,
    counted: 0, road: 0, gravel: 0, loose: 0, rough: 0, unknownPath: 0, unknownStreet: 0, walk: 0, scenic: 0, water: 0,
    repeated: 0, notes: [], profile: [] };
  const seen = new Set();
  if (path.length) r.profile.push([0, g.height[tail(g, path[0])] / 10]);
  path.forEach((d, i) => {
    const m = metres(g, d), level = calm(g, d), e = d >> 1, node = tail(g, d), kind = surface(g, d);
    const here = { at: [g.lon[node] / 1e5, g.lat[node] / 1e5], from: r.metres, metres: 0 };
    if (i && crosses(g, path[i - 1], d)) {
      r.notes.push({ kind: 'crossing', street: busyStreetAt(g, node), marked: !!(g.flags[node] & CROSS_MARKED), ...here });
    }
    if (i && g.flags[node] & CYCLE_GATE) r.notes.push({ kind: 'gate', street: streetName(g, d), ...here });
    r.seconds += seconds(g, path, i, bike);
    r.metres += m;
    r.up += climb(g, d);
    r.steep += steep(g, d);
    r.by[level] += m;
    r.kinds[look(g, d)] += m;
    if (level === BUSY && bikeLane(g, d) === 1) r.busyLane += m;
    if (level === AWAY && bikeLane(g, d) === 2) r.protectedLane += m;
    if (!isPath(g, d)) {
      r.road += m;
      if (g.count[e]) r.counted += m;
    }
    if (kind === GRAVEL) r.gravel += m;
    if (isLoose(g, d)) r.loose += m;
    if (kind === ROUGH) r.rough += m;
    if (kind === UNKNOWN) r[isPath(g, d) ? 'unknownPath' : 'unknownStreet'] += m;
    if (isWalk(g, d)) r.walk += m;
    r.scenic += (m * g.scenic[e]) / 255;
    r.water += (m * g.water[e]) / 255;
    if (seen.has(e)) r.repeated += m;
    seen.add(e);
    r.profile.push([r.metres, g.height[headOf(g, d)] / 10]);
  });
  const add = (kind, test, options, more = () => ({})) => {
    for (const x of stretches(g, path, test, options)) r.notes.push({ kind, ...x, ...more(x) });
  };
  const lane = (d) => bikeLane(g, d) === 1;
  add('busy', (d) => calm(g, d) === BUSY && !isWalk(g, d),
    { gap: 15, least: 30, start: (d, now) => lane(d) === lane(now.ids[0]) && streetName(g, d) === now.street },
    (x) => ({ lane: lane(x.ids[0]), ...busiest(g, x.ids) }));
  add('steep', (d) => steep(g, d) >= 15 && steepest(g, d) >= 7, { gap: 40, least: 45 }, (x) => ({
    metres: x.ids.reduce((sum, d) => sum + steep(g, d), 0), grade: Math.max(...x.ids.map((d) => steepest(g, d))) }));
  add('gravel', (d) => surface(g, d) === GRAVEL, { gap: 80, least: 15 });
  add('rough', (d) => surface(g, d) === ROUGH, { gap: 40, least: 1 });
  add('unknown', (d) => surface(g, d) === UNKNOWN && isPath(g, d), { gap: 40, least: 60 });
  add('walk', (d) => isWalk(g, d), { gap: 5, least: 1 });
  return r;
}

/** The highest traffic count on a stretch, if anyone has counted it. */
function busiest(g, ids) {
  const [vehicles, year] = ids.map((d) => (g.count[d >> 1] ? g.counts[g.count[d >> 1] - 1] : [0, 0])).sort((p, q) => q[0] - p[0])[0];
  return { vehicles, year };
}

function busyStreetAt(g, node) {
  for (let i = g.start[node]; i < g.start[node + 1]; i++) {
    if (isHeavy(g, g.leaving[i]) && streetName(g, g.leaving[i])) return streetName(g, g.leaving[i]);
  }
  return '';
}

/**
 * The kind of road a stretch is shown as: 0 path, 1 separated lane, 2 painted lane, 3 quiet street, 4 some traffic, 5 busy with no lane.
 */
export const look = (g, d) => {
  const lane = bikeLane(g, d), level = calm(g, d);
  if (isSeparated(g, d)) return 1;
  if (level === AWAY) return 0;
  return lane === 1 ? 2 : level + 2;
};

/**
 * Every street and path that can be ridden, one map feature for each kind of road, by its look(). Quiet streets come apart
 * from the rest, because there are so many of them. A lane in one direction only counts as a lane.
 */
export function network(g) {
  const kinds = [[], [], [], [], [], []];
  for (let e = 0; e < g.a.length; e++) {
    const ways = [e * 2, e * 2 + 1].filter((d) => canRide(g, d));
    if (!ways.length || isWalk(g, ways[0]) || isLink(g, ways[0]) || surface(g, ways[0]) === ROUGH) continue;
    kinds[Math.min(...ways.map((d) => look(g, d)))].push(shape(g, e * 2).map((p) => p.map((v) => Math.round(v * 1e5) / 1e5)));
  }
  const features = kinds.map((coordinates, level) => ({ type: 'Feature', properties: { level }, geometry: { type: 'MultiLineString', coordinates } }));
  return { streets: [features[3]], rest: features.filter((_, level) => level !== 3) };
}

/** The ride as one line of [lon, lat], and as pieces of one look each for drawing. */
export function line(g, path) {
  const points = [], pieces = [];
  for (const d of path) {
    const s = shape(g, d), level = look(g, d), last = pieces[pieces.length - 1];
    points.push(...(points.length ? s.slice(1) : s));
    if (last && last.level === level) last.points.push(...s.slice(1));
    else pieces.push({ level, points: s });
  }
  return { points, pieces };
}

// ------------------------------------------------------------------ choosing rides

function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Share of the shorter ride that the two have in common. */
function overlap(g, p, q) {
  const edges = new Set(p.path.map((d) => d >> 1));
  let same = 0;
  for (const d of new Set(q.path.map((x) => x >> 1))) if (edges.has(d)) same += g.len[d] / 10;
  return same / Math.max(1, Math.min(p.metres - p.repeated, q.metres - q.repeated));
}

function pathCost(g, prices, path) {
  let sum = 0;
  path.forEach((d, i) => { sum += prices.cost[d] + (i ? passing(g, prices, path[i - 1], d) : 0); });
  return sum;
}

/**
 * Points worth riding through, reachable from the start, with how far along the network they are.
 * Favours calm, pretty places well away from busy roads.
 */
function sights(g, prices, from, scenic, rand, reach) {
  const { best, via } = search(g, prices, from), n = g.lon.length, far = new Float64Array(n).fill(-1);
  far[from] = 0;
  const distance = (v) => {
    const stack = [];
    while (far[v] < 0) { stack.push(v); v = tail(g, via[v]); }
    let sum = far[v];
    while (stack.length) { v = stack.pop(); sum += metres(g, via[v]); far[v] = sum; }
    return sum;
  };
  const picks = [];
  for (let v = 0; v < n; v++) {
    if (best[v] === Infinity || v === from || via[v] < 0) continue;
    const d = via[v], length = distance(v);
    if (length > reach || calm(g, d) > QUIET || isLink(g, d) || isWalk(g, d)) continue;
    const pretty = g.scenic[d >> 1] / 255;
    if (rand() < (0.15 + pretty * (0.3 + scenic * 0.5)) * (calm(g, d) === AWAY ? 1 : 0.5)) picks.push({ v, length, pretty });
  }
  return picks;
}

/**
 * Rides of about `target` metres from `from` to `to` (the same node for a loop), through `stop` if there is one.
 * Tries many shapes and scores the results; it does not promise the best possible ride.
 */
function wander(g, prices, prefs, { from, to, stop, target, tries, seed }) {
  const rand = random(seed), at = (v) => [g.lon[v] / 1e5, g.lat[v] / 1e5];
  const picks = sights(g, prices, from, prefs.scenic, rand, target * 0.75);
  const base = stop >= 0 ? route(g, prices, from, stop) : null;
  if (!picks.length || (stop >= 0 && !base)) return [];
  const baseLength = base ? base.reduce((sum, d) => sum + metres(g, d), 0) : 0;
  const found = [];
  let stretch = 1.3; // how much longer the network is than a straight line; learned as we go
  for (let i = 0; i < tries; i++) {
    let stops = null, error = Infinity;
    for (let j = 0; j < 60; j++) {
      const p = picks[Math.floor(rand() * picks.length)];
      let s, total;
      if (stop >= 0) {
        s = [from, stop, p.v, to];
        total = baseLength + (between(g, at(stop), at(p.v)) + between(g, at(p.v), at(to))) * stretch;
      } else if (from !== to) {
        // Going by way of two places gives calmer long rides than one far-off corner does. Try some of each.
        const q = i % 3 ? picks[Math.floor(rand() * picks.length)] : null;
        s = q ? [from, p.v, q.v, to] : [from, p.v, to];
        total = s.slice(1).reduce((sum, v, k) => sum + between(g, at(s[k]), at(v)), 0) * stretch;
      } else {
        const q = picks[Math.floor(rand() * picks.length)];
        const a = between(g, at(from), at(p.v)), b = between(g, at(p.v), at(q.v)), c = between(g, at(q.v), at(from));
        if (Math.min(a, b, c) < 0.15 * (a + b + c)) continue; // too thin to be a loop
        s = [from, p.v, q.v, to];
        total = (a + b + c) * stretch;
      }
      const off = Math.abs(total / target - 1) - 0.12 * p.pretty;
      if (off < error) { error = off; stops = s; }
    }
    if (!stops) continue;
    const raw = chain(g, prices, stops);
    if (!raw) continue;
    const path = trim(g, raw, new Set([stop]));
    const straight = stops.slice(1).reduce((sum, v, k) => sum + between(g, at(stops[k]), at(v)), 0);
    const real = raw.reduce((sum, d) => sum + metres(g, d), 0);
    if (straight > 0) stretch = 0.7 * stretch + 0.3 * Math.min(2.5, Math.max(1.05, real / straight));
    if (path.length && !(from !== to && passesEnd(g, path, at(to)))) found.push(path);
  }
  return found;
}

/** Rides of about `target` metres that call at every node of a tour, with detours by nice places added between them. */
function wanderBy(g, prices, prefs, { tours, target, tries, seed }) {
  const rand = random(seed), at = (v) => [g.lon[v] / 1e5, g.lat[v] / 1e5];
  const picks = sights(g, prices, tours[0][0], prefs.scenic, rand, target * 0.75);
  if (!picks.length) return [];
  const pick = () => picks[Math.floor(rand() * picks.length)];
  const lengths = tours.map((tour) => tour.slice(1).map((v, k) => (route(g, prices, tour[k], v) || []).reduce((sum, d) => sum + metres(g, d), 0)));
  const keep = new Set(tours[0].slice(1)), found = [];
  let stretch = 1.3; // as in wander()
  for (let i = 0; i < tries; i++) {
    const which = rand() < 0.6 ? 0 : Math.floor(rand() * tours.length), tour = tours[which], parts = lengths[which];
    const base = parts.reduce((sum, m) => sum + m, 0);
    let stops = null, error = Infinity;
    for (let j = 0; j < 60; j++) {
      const p = pick(), q = i % 2 ? pick() : null, k = Math.floor(rand() * parts.length), via = q ? [p.v, q.v] : [p.v];
      const s = [tour[k], ...via, tour[k + 1]], added = s.slice(1).reduce((sum, v, n) => sum + between(g, at(s[n]), at(v)), 0);
      const off = Math.abs((base - parts[k] + added * stretch) / target - 1) - 0.12 * p.pretty;
      if (off < error) { error = off; stops = [...tour.slice(0, k + 1), ...via, ...tour.slice(k + 1)]; }
    }
    const raw = chain(g, prices, stops);
    if (!raw) continue;
    const straight = stops.slice(1).reduce((sum, v, k) => sum + between(g, at(stops[k]), at(v)), 0);
    const real = raw.reduce((sum, d) => sum + metres(g, d), 0);
    if (straight > 0) stretch = 0.7 * stretch + 0.3 * Math.min(2.5, Math.max(1.05, real / straight));
    const path = trim(g, raw, keep);
    if (path.length) found.push(path);
  }
  return found;
}

/** Does a one-way ride go right by where it is meant to end, and then carry on for a good while? */
function passesEnd(g, path, end) {
  let left = 0;
  for (let i = path.length - 1; i > 0; i--) {
    const v = tail(g, path[i]);
    left += metres(g, path[i]);
    if (left > 2500 && between(g, [g.lon[v] / 1e5, g.lat[v] / 1e5], end) < 250) return true;
  }
  return false;
}

const less = (v) => Math.max(0, v - 1);

/** The choices asked for, then nearby ones that trade one thing for another. Road types never change. */
function variants(prefs) {
  const { traffic, hills, scenic } = prefs, strict = traffic === 2;
  return [
    {}, { traffic: strict ? 2 : 1, hills: less(hills), scenic: less(scenic) }, { hills: 2, scenic: less(scenic) },
    { hills: less(hills), scenic: 2 }, { traffic: strict ? 2 : 0, hills: 0, scenic: 0 }, { traffic: 2, hills: less(hills), scenic: 0 },
  ].map((change) => ({ ...prefs, ...change }));
}

// How far the nearest usable road or path may be, in metres. More at the end, since a lake or a big park is pinned in its middle.
const START_REACH = 400, END_REACH = 1000;

const POCKET = 3000; // metres of road and path

/**
 * Finds edges cut off from the rest by road types that are ruled out, such as the paths of a park with busy roads all round it,
 * or a one-way street that only leads to a busy one. A ride that starts there can't leave, or can't come back, even when the
 * next street over would do.
 */
function pockets(g, prefs) {
  // Tarjan's algorithm: every point in a group can be reached from every other.
  const n = g.lon.length, order = new Int32Array(n), low = new Int32Array(n), group = new Int32Array(n).fill(-1);
  const next = g.start.slice(0, n), stack = [], trail = [], size = [];
  let count = 0;
  for (let first = 0; first < n; first++) {
    if (order[first]) continue;
    trail.push(first);
    while (trail.length) {
      const v = trail[trail.length - 1];
      if (!order[v]) { order[v] = low[v] = ++count; stack.push(v); }
      let deeper = false;
      while (next[v] < g.start[v + 1]) {
        const d = g.leaving[next[v]++], w = headOf(g, d);
        if (group[w] >= 0 || !allowed(g, d, prefs)) continue;
        if (!order[w]) { trail.push(w); deeper = true; break; }
        low[v] = Math.min(low[v], order[w]);
      }
      if (deeper) continue;
      trail.pop();
      if (low[v] === order[v]) {
        let w;
        do { w = stack.pop(); group[w] = size.length; } while (w !== v);
        size.push(0);
      }
      if (trail.length) low[trail[trail.length - 1]] = Math.min(low[trail[trail.length - 1]], low[v]);
    }
  }
  for (let e = 0; e < g.a.length; e++) if (group[g.a[e]] === group[g.b[e]]) size[group[g.a[e]]] += g.len[e] / 10;
  return (e) => group[g.a[e]] !== group[g.b[e]] || size[group[g.a[e]]] < POCKET;
}

/** The road or path nearest to each end and stop that the choices allow, away from cut-off corners, or how far the first end without one is. */
function settle(network, ask, prefs) {
  const spots = [], inPocket = pockets(network, prefs);
  const usable = (e) => !isWalk(network, e * 2) && (allowed(network, e * 2, prefs) || allowed(network, e * 2 + 1, prefs));
  const stops = ask.stops || [];
  for (const point of [ask.start, ...(ask.end ? [ask.end] : []), ...stops]) {
    const start = point === ask.start, reach = start ? START_REACH : END_REACH;
    let spot = nearest(network, point, usable);
    if (spot.distance <= reach && inPocket(spot.edge)) {
      const open = nearest(network, point, (e) => usable(e) && !inPocket(e));
      if (open.distance <= reach) spot = open;
    }
    if (spot.distance > reach) {
      const far = { problem: start ? 'start-far' : 'end-far', distance: spot.distance };
      return { far: stops.includes(point) ? { ...far, stop: stops.indexOf(point) } : far };
    }
    spots.push(spot);
  }
  return { spots };
}

// What saying yes to each road type that is off would change.
const openings = (prefs) => Object.entries({
  some: !prefs.some && { some: true },
  lane: !prefs.lane && { lane: true },
  busy: !bareBusy(prefs) && { busy: true, traffic: Math.min(prefs.traffic, 1) },
  gravel: !prefs.gravel && { gravel: 2 },
  rough: !prefs.rough && { rough: true },
}).filter(([, change]) => change);

/** Which of the road types that are off a stretch belongs to. */
function barredBy(g, d) {
  const kind = surface(g, d);
  if (kind === ROUGH) return 'rough';
  if (calm(g, d) === BUSY) return bikeLane(g, d) === 1 ? 'lane' : 'busy';
  if (calm(g, d) === SOME) return 'some';
  return 'gravel';
}

/**
 * Why there is no ride. Tries again with the road types that are off, and says how much of each a ride can't do without.
 *
 * Returns { problem: 'blocked', ways: [{ change, needs: [{ type, metres, street }] }] }, with the smallest change first,
 * or `far` when no choice would help, or { problem: 'cut-off', distance } when the map has no way through at all,
 * which among islands is because of the water: { problem: 'island' }.
 */
function why(network, ask, prefs, far) {
  if (ask.explained) return { problem: 'no-way' };
  const open = openings(prefs);
  const attempt = (types) => {
    const change = Object.assign({}, ...open.filter(([type]) => types.includes(type)).map(([, c]) => c)), wide = { ...prefs, ...change };
    if (!ask.end) return findRides(network, { ...ask, prefs: wide, tries: 6, explained: true }).rides ? { change, needs: types.map((type) => ({ type })), total: 0 } : null;
    const { spots } = settle(network, ask, wide);
    if (!spots) return null;
    const { graph: g, nodes: [from, end] } = withStops(network, spots), prices = price(g, wide);
    const barred = (d) => !allowed(g, d, prefs);
    for (let d = 0; d < prices.cost.length; d++) if (barred(d)) prices.cost[d] *= 20; // as little as possible of what was ruled out
    const path = chain(g, prices, ask.back ? [from, end, from] : [from, end], 1);
    if (!path) return null;
    const needs = {}, seen = new Set();
    for (const d of path) {
      if (!barred(d) || seen.has(d >> 1)) continue;
      seen.add(d >> 1);
      const need = needs[barredBy(g, d)] ||= { metres: 0, streets: {} }, name = streetName(g, d);
      need.metres += metres(g, d);
      if (name) need.streets[name] = (need.streets[name] || 0) + metres(g, d);
    }
    const list = Object.entries(needs).map(([type, { metres: m, streets }]) => {
      const [street, along] = Object.entries(streets).sort((p, q) => q[1] - p[1])[0] || ['', 0];
      return { type, metres: m, street: along > m / 2 ? street : '' };
    });
    return { change, needs: list, total: list.reduce((sum, x) => sum + x.metres, 0) };
  };
  const single = open.map(([type]) => attempt([type])).filter(Boolean).sort((p, q) => p.total - q.total);
  if (single.length) return { problem: 'blocked', ways: single.filter((w) => w.total <= single[0].total * 3 + 100).slice(0, 2) };
  // No one road type is enough. Start from all of them, and leave out each that turns out not to matter.
  let types = open.map(([type]) => type), all = types.length > 1 && attempt(types);
  if (all) {
    for (const type of ['rough', 'busy', 'gravel', 'lane', 'some']) {
      const fewer = types.filter((t) => t !== type), enough = fewer.length < types.length && attempt(fewer);
      if (enough) { types = fewer; all = enough; }
    }
    return { problem: 'blocked', ways: [all] };
  }
  if (far) return far;
  if (!ask.end) return { problem: 'no-way' };
  const any = { ...prefs, ...Object.assign({}, ...open.map(([, c]) => c)) }, { spots } = settle(network, ask, any);
  if (!spots) return { problem: 'no-way' };
  const { graph: g, nodes } = withStops(network, spots), { best } = search(g, price(g, any), nodes[0]);
  let distance = Infinity;
  for (let v = 0; v < best.length; v++) if (best[v] < Infinity) distance = Math.min(distance, between(g, [g.lon[v] / 1e5, g.lat[v] / 1e5], ask.end));
  return network.islands ? { problem: 'island' } : { problem: 'cut-off', distance };
}

/** The same for a ride with stops. If it is about one of them, `stop` is its place in ask.stops, and that stop is explained alone. */
function whyNot(network, ask, prefs, stop, far) {
  if (stop === undefined) return why(network, { ...ask, stops: [] }, prefs, far);
  const found = why(network, { ...ask, end: ask.stops[stop], back: true, stops: [] }, prefs, far);
  if (found.ways && !found.ways[0].needs.length) return { problem: 'no-way', stop }; // it can be reached, but not left for the end
  return { ...found, stop };
}

/**
 * Up to three rides.
 *
 * ask.start, ask.end   [lon, lat]; no end means a loop
 * ask.back             ride back again from the end
 * ask.stops            [[lon, lat], ...] to call at on the way, in whatever order suits
 * ask.minutes or .km   how long the whole ride should be, or [least, most]; neither means no longer than it needs to be
 * ask.prefs            see DEFAULTS
 * ask.bike             a key of BIKES
 *
 * Each ride has `stops`, in the order it reaches them: { i: place in ask.stops, along: metres, index: place in the points of line() }.
 *
 * Returns { rides, all, graph } or { problem }, as why() explains it, with `stop` as well when it is about one of the stops. stopGaps is like
 * fromEnd, for each stop. fromEnd is how many metres from ask.end the ride gets. With tooShort, the time or distance asked for is less than any way there
 * needs, and the rides are the most direct ones instead. `all` holds every ride that was looked at, best first, for moreRides().
 */
export function findRides(network, ask) {
  const prefs = { ...DEFAULTS, ...ask.prefs }, bike = BIKES[ask.bike] || BIKES.regular;
  const { spots, far } = settle(network, ask, prefs);
  if (far) return whyNot(network, ask, prefs, far.stop, far);
  const { graph: g, nodes } = withStops(network, spots);
  const from = nodes[0], end = ask.end ? nodes[1] : from, to = ask.end && !ask.back ? end : from;
  const by = nodes.slice(ask.end ? 2 : 1), tour = by.length ? (ask.back && ask.end ? [...by, end] : by) : null;
  const keep = new Set([...by, end]);
  const distance = (path) => path.reduce((sum, d) => sum + metres(g, d), 0);
  const time = (path) => path.reduce((sum, d, i) => sum + seconds(g, path, i, bike), 0);
  const total = (path, test) => path.reduce((sum, d) => sum + (test(d) ? metres(g, d) : 0), 0);
  const gravelly = (path) => total(path, (d) => isLoose(g, d)) / distance(path) > GRAVEL_SHARE;
  const leastBusy = (list) => Math.min(...list.map((c) => total(c.path, (d) => look(g, d) === 5)));
  const length = ask.km ? distance : time;
  const wanted = [ask.km || ask.minutes || 0].flat().map((v) => v * (ask.km ? 1000 : 60)), target = wanted[0], most = wanted.at(-1);
  const range = most > target, near = range ? 0.02 : 0.12; // how far off a ride may be
  const off = (m) => (range && m >= target && m <= most ? 0 : m / (m > target ? most : target) - 1);
  // A range is searched at three lengths, so that there are short rides and long ones to choose from.
  const goals = range ? [1 / 6, 1 / 2, 5 / 6].map((part) => target + part * (most - target)) : [target, target];

  const attempt = (choice) => {
    const prices = price(g, choice);
    let candidates = [], shortest = 0, tours;
    if (tour) {
      const { orders, lost } = visits(g, prices, from, tour, to);
      if (!orders?.length) return { prices, candidates, lost: lost < by.length ? lost : undefined };
      tours = orders;
      const repeat = 1.6; // there and back to a stop is fine
      for (const p of variants(choice).map((v) => price(g, v))) {
        const path = chain(g, p, tours[0], repeat);
        if (path) candidates.push({ path, off: 0 });
      }
      for (const order of tours.slice(1)) candidates.push({ path: chain(g, prices, order, repeat), off: 0 });
      shortest = Math.min(...candidates.map((c) => length(c.path)));
      if (!target) {
        const dearer = new Map(), most = 1.5 * Math.min(...candidates.map((c) => distance(c.path)));
        const avoid = (path) => { for (const d of new Set(path.map((x) => x >> 1))) dearer.set(d, Math.min(4, (dearer.get(d) || 1) * 1.35)); };
        for (const c of candidates) avoid(c.path);
        for (let i = 0; i < 6; i++) {
          const path = chain(g, prices, tours[i % tours.length], repeat, dearer);
          avoid(path);
          if (distance(path) <= most) candidates.push({ path: withoutKnots(g, path, keep), off: 0 });
        }
      }
    } else if (ask.end) {
      for (const p of variants(choice).map((v) => price(g, v))) {
        const path = ask.back ? chain(g, p, [from, end, from], 2.2) : route(g, p, from, end);
        if (path) candidates.push({ path, off: 0 });
      }
      shortest = Math.min(...candidates.map((c) => length(c.path)));
      // The choices often agree on one way. To have something to compare, make the streets used so far dearer and look again.
      if (!target && candidates.length) {
        const dearer = new Map(), most = 1.5 * Math.min(...candidates.map((c) => distance(c.path)));
        const avoid = (path) => { for (const d of new Set(path.map((x) => x >> 1))) dearer.set(d, Math.min(4, (dearer.get(d) || 1) * 1.35)); };
        for (const c of candidates) avoid(c.path);
        for (let i = 0; i < 6; i++) {
          const path = ask.back ? chain(g, prices, [from, end, from], 2.2, dearer) : route(g, prices, from, end, dearer);
          if (!path) break;
          avoid(path);
          if (distance(path) <= most) candidates.push({ path: ask.back ? path : withoutKnots(g, path, new Set()), off: 0 });
        }
      }
    }
    const tooShort = !!target && shortest > most * 1.05;
    if (target && !tooShort) {
      // Turn minutes into metres. Climbing and stops slow a ride, so correct the guess once from what we find.
      let scale = ask.km ? 1 : (bike.speed / 3.6) * 0.85;
      const direct = candidates;
      candidates = [];
      for (let round = 0; round < goals.length; round++) {
        const goal = goals[round] * scale;
        const seeded = (ask.seed || 1) * 7919 + round;
        const found = tour ? wanderBy(g, prices, choice, { tours, target: goal, seed: seeded, tries: ask.tries || Math.max(12, Math.round(90 / (tour.length + 2))) }) : wander(g, prices, choice, { from, to, stop: ask.back && ask.end ? end : -1, target: goal,
          tries: ask.tries || (from === to || ask.end && ask.back ? 26 : 40), seed: seeded });
        candidates.push(...found);
        const lengths = found.map(length).sort((p, q) => p - q);
        if (!lengths.length) break;
        scale *= Math.max(0.6, Math.min(1.6, goals[round] / lengths[lengths.length >> 1]));
      }
      candidates = [...candidates, ...direct.map((c) => c.path)].map((path) => ({ path, off: off(length(path)) }));
      const least = Math.min(...candidates.map((c) => Math.abs(c.off)));
      candidates = candidates.filter((c) => Math.abs(c.off) <= Math.max(near, least + 0.03));
    }
    return { prices, candidates, tooShort };
  };

  if (ask.end && !tour && between(g, ask.start, ask.end) < 30) return { problem: 'same-place' };
  let { prices, candidates, tooShort, lost } = attempt(prefs);
  if (prefs.gravel === 1 && candidates.length) {
    let mild = candidates.filter((c) => !gravelly(c.path));
    if (!mild.length) mild = attempt({ ...prefs, gravelCost: 4 }).candidates.filter((c) => !gravelly(c.path));
    // Gravel is never avoided by going onto busy roads instead.
    if (mild.length && leastBusy(mild) <= leastBusy(candidates) + 300) candidates = mild;
  }
  if (!candidates.length) return whyNot(network, ask, prefs, lost);

  const rides = candidates.map((c) => {
    const ride = describe(g, c.path, bike);
    ride.off = c.off;
    if (range) ride.part = Math.max(0, Math.min(2, Math.floor((3 * (length(c.path) - target)) / (most - target)))); // the short, middle or long third
    const cost = pathCost(g, prices, c.path);
    // For a set length, compare how nice each metre is; otherwise compare whole rides.
    ride.score = target && !tooShort
      ? cost / ride.metres + (1.5 * ride.repeated) / ride.metres + 2 * Math.max(0, Math.abs(c.off) - 0.03)
      : cost;
    return ride;
  });
  rides.sort((p, q) => p.score - q.score);
  const chosen = [];
  // From a range, a short, a middling and a long ride if they are nearly as nice.
  if (range && !tooShort) for (const ride of rides) if (ride.score <= rides[0].score * 1.35 && apart(chosen, ride) && chosen.every((c) => overlap(g, c, ride) < 0.65)) chosen.push(ride);
  const limit = target && !tooShort ? [0.5, 0.65, 0.8] : [0.8, 0.9];
  for (const most of limit) {
    for (const ride of rides) {
      if (chosen.length === 3) break;
      if (chosen.includes(ride) || (chosen.length && target && ride.score > chosen[0].score * 1.6)) continue;
      if (chosen.every((c) => overlap(g, c, ride) < most) && (!chosen.length || worthShowing(chosen, ride, target))) chosen.push(ride);
    }
  }
  // Still fewer than three: a plainly different way is worth seeing even when it is not better at anything.
  for (const most of [0.6, 0.75, 0.85]) {
    for (const ride of rides) {
      if (chosen.length < 3 && !chosen.includes(ride) && ride.score < chosen[0].score * 1.7 && chosen.every((c) => overlap(g, c, ride) < most)) chosen.push(ride);
    }
  }
  for (const ride of rides) ride.stops = calls(g, ride.path, by);
  return { rides: label(chosen), all: rides, graph: g, stopGaps: spots.slice(ask.end ? 2 : 1).map((s) => s.distance), tooShort, tooMuchGravel: prefs.gravel === 1 && gravelly(chosen[0].path), fromStart: spots[0].distance, fromEnd: ask.end ? spots[1].distance : 0 };
}

// ------------------------------------------------------------------ rides not seen before

const apart = (list, ride) => list.every((r) => r.part !== ride.part);
const FRESH = { score: 1.2, busy: 0.03, overlap: 0.5, searches: 4 };

/** A number for each stretch of a ride, to know the ride again another day. The numbers stay the same when the road map is rebuilt. */
export function markOf(g, path) {
  const spot = (v) => Math.imul(g.lon[v], 0x9e3779b1) ^ Math.imul(g.lat[v], 0x85ebca6b);
  const one = (d) => { const h = Math.imul(spot(tail(g, d)) + spot(headOf(g, d)) | 0, 0xc2b2ae35); return (h ^ (h >>> 15)) >>> 0; };
  return [...new Set(path.map(one))];
}

/** Is this much the same ride as one shown on another day? A short ride inside a much longer one is not. */
function known(g, ride, marks) {
  const like = marks.filter(({ metres: m }) => ride.metres / m > 0.75 && ride.metres / m < 1.33);
  if (!like.length) return false;
  const parts = ride.path.map((d) => [markOf(g, [d])[0], metres(g, d)]);
  return like.some(({ stretches: s }) => {
    return parts.reduce((sum, [mark, m]) => sum + (s.has(mark) ? m : 0), 0) >= FRESH.overlap * ride.metres;
  });
}

/**
 * Rides for one ask, three at a time. Each call gives three that are plainly different from those before, as findRides() would return them.
 * ask.known holds the rides shown on other days, as [{ metres, stretches: markOf() }]. The first three are the best ride and two
 * that are not among those. When there are no more good ones the first three come again, with `round` set.
 */
export function moreRides(network, ask) {
  const found = [], shown = [], marks = (ask.known || []).map((k) => ({ ...k, stretches: new Set(k.stretches) }));
  let first;
  const old = (ride) => (ride.known ??= known(found[0].graph, ride, marks));
  const search = () => found.push(findRides(network, { ...ask, seed: found.length + 1 }));
  /** Fill `got` up to three with good rides that are not like any shown, searching again if need be. */
  const fill = (got) => {
    const { graph: g, rides: [best] } = found[0], busy = Math.max(FRESH.busy, best.kinds[5] / best.metres);
    const take = (test) => {
      const good = found.flatMap((f) => f.all || []).filter((r) => r.score <= best.score * FRESH.score && r.kinds[5] / r.metres <= busy);
      for (const r of good.sort((p, q) => p.score - q.score)) {
        if (got.length < 3 && test(r) && [...shown, ...got].every((s) => overlap(g, s, r) < FRESH.overlap)) got.push(r);
      }
    };
    take((r) => !old(r) && apart(got, r)); // for a range; otherwise only the first gets by
    take((r) => !old(r));
    for (let i = 0; got.length < 3 && i < FRESH.searches; i++) { search(); take((r) => !old(r)); }
    return () => take(() => true);
  };
  return () => {
    if (!found.length) {
      search();
      const [start] = found;
      if (start.problem || start.tooShort || !(ask.minutes || ask.km)) return start;
      const [best, ...rest] = start.rides;
      old(best); // so that whoever keeps the list knows it is on it
      first = start.rides;
      if (rest.some(old)) {
        first = [best, ...rest.filter((r) => !old(r))];
        fill(first);
        for (const r of rest) if (first.length < 3 && !first.includes(r)) first.push(r);
      }
      shown.push(...first);
      return { ...start, rides: label(first) };
    }
    const got = [];
    fill(got)();
    if (!got.length) shown.length = 0;
    const rides = got.length ? got : first, tooMuchGravel = (ask.prefs?.gravel ?? DEFAULTS.gravel) === 1 && rides[0].loose / rides[0].metres > GRAVEL_SHARE;
    shown.push(...rides);
    return { ...found[0], rides: label(rides), tooMuchGravel, round: !got.length };
  };
}

/** Where a ride first reaches each of some nodes, in the order it does. */
export function calls(g, path, nodes) {
  const out = [], left = new Map(nodes.map((v, i) => [v, i]));
  let along = 0, index = 0, edges = 0;
  for (const d of path) {
    edges++;
    along += metres(g, d);
    index += shape(g, d).length - 1;
    const i = left.get(headOf(g, d));
    if (i === undefined) continue;
    left.delete(headOf(g, d));
    out.push({ i, along, index, edges });
  }
  return out;
}

/** A second or third ride has to be better at something. */
function worthShowing(chosen, ride, target) {
  if (target) return true;
  return chosen.every((c) => stress(ride) < stress(c) - 100 || ride.up < c.up * 0.8 - 5
    || ride.metres < c.metres * 0.94 || ride.scenic / ride.metres > c.scenic / c.metres + 0.08);
}

/** Metres that count against a ride for traffic: busy road in full, half with a painted lane, some traffic a third. */
export const stress = (r) => r.by[BUSY] - 0.5 * r.busyLane + r.by[SOME] / 3;

function label(rides) {
  const tests = [
    ['Quietest', (r) => stress(r) / r.metres, 0.03],
    ['Flattest', (r) => r.up, 10],
    ['Most scenic', (r) => -r.scenic / r.metres, 0.05],
    ['Shortest', (r) => r.metres, 200],
  ];
  for (const r of rides) r.labels = [];
  if (rides.length < 2) return rides;
  for (const [name, value, margin] of tests) {
    const order = [...rides].sort((p, q) => value(p) - value(q));
    if (value(order[1]) - value(order[0]) >= margin) order[0].labels.push(name);
  }
  return rides;
}
