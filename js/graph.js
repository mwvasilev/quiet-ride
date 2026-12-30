// The road network for one region, as written by tools/build_region.py.
//
// File: gzip of [uint32 header length][JSON header][blocks]. header.blocks lists [name, type, length] in
// order, each padded to 4 bytes. Lengths are in decimetres, heights and climbs in decimetres,
// steepUp/steepDown in metres above 6%, maxUp/maxDown in fifths of a percent, coordinates in 1e-5 degrees.
//
// An edge can be ridden two ways. A "directed edge" d is edge*2 for a to b, edge*2+1 for b to a.

export const AWAY = 0, QUIET = 1, SOME = 2, BUSY = 3;
export const SIGNAL = 1, CROSS_MARKED = 2, CROSS_BARE = 4, CYCLE_GATE = 8;
export const PAVED = 0, GRAVEL = 1, ROUGH = 2, UNKNOWN = 3;
const CAN_FORWARD = 1, CAN_BACK = 2, WALK = 4, BESIDE = 8, LINK = 16, HEAVY = 128, TRAIL = 256, ROUTE = 512, SEPARATED = 1024, HIGHWAY = 2048;

const TYPES = { u1: Uint8Array, u2: Uint16Array, u4: Uint32Array, i2: Int16Array, i4: Int32Array };
const PER_EDGE = ['a', 'b', 'len', 'up', 'down', 'steepUp', 'steepDown', 'maxUp', 'maxDown', 'way', 'calm',
  'scenic', 'water', 'name', 'count', 'gap'];

export async function loadGraph(url) {
  const response = await fetch(url, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`Could not load ${url}: ${response.status}`);
  return decode(await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}

export function decode(buffer) {
  const size = new DataView(buffer).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, size)));
  const g = { ...head };
  let at = 4 + size;
  for (const [key, type, length] of head.blocks) {
    g[key] = new TYPES[type](buffer, at, length);
    at += Math.ceil(g[key].byteLength / 4) * 4;
  }
  g.kx = 111320 * Math.cos((head.center[1] * Math.PI) / 180);
  g.ky = 110574;
  connect(g);
  g.gap = shortBits(g);
  return g;
}

export const LANE_GAP = 1, HOP = 2;
const GAP = 40, HOP_LENGTH = 50;

/**
 * Short bits of busy road with no lane that should not close a way to someone avoiding busy roads.
 *
 * HOP: a few metres along a busy road from one side street to the next, much the same as crossing it.
 *
 * LANE_GAP: edges where a bike lane on a busy road stops for a few metres and then carries on, as many do at a junction.
 * Without this, one break of 20 m would close the whole street to someone who only wants busy roads with a lane.
 */
function shortBits(g) {
  const gap = new Uint8Array(g.a.length), seen = new Uint8Array(g.a.length), touching = new Map();
  const bare = (e) => calm(g, e * 2) === BUSY && !bikeLane(g, e * 2) && !bikeLane(g, e * 2 + 1) && g.names[g.name[e]];
  for (let e = 0; e < g.a.length; e++) {
    if (!isHeavy(g, e * 2) || !g.names[g.name[e]]) continue;
    for (const v of [g.a[e], g.b[e]]) touching.set(v, [...(touching.get(v) || []), e]);
  }
  const aside = (v) => { // is there a calmer way off the busy road here?
    for (let i = g.start[v]; i < g.start[v + 1]; i++) if (calm(g, g.leaving[i]) < BUSY && !isWalk(g, g.leaving[i]) && !isLink(g, g.leaving[i])) return true;
    return false;
  };
  for (let e = 0; e < g.a.length; e++) {
    if (calm(g, e * 2) === BUSY && !bikeLane(g, e * 2) && g.len[e] <= HOP_LENGTH * 10 && aside(g.a[e]) && aside(g.b[e])) gap[e] = HOP;
  }
  for (let e = 0; e < g.a.length; e++) {
    if (seen[e] || !bare(e)) continue;
    const run = [e], ends = new Set();
    let length = 0;
    seen[e] = 1;
    for (let i = 0; i < run.length; i++) {
      length += g.len[run[i]] / 10;
      for (const v of [g.a[run[i]], g.b[run[i]]]) {
        for (const f of touching.get(v)) {
          if (g.name[f] !== g.name[e]) continue;
          if (!bare(f)) ends.add(v);
          else if (!seen[f]) { seen[f] = 1; run.push(f); }
        }
      }
    }
    if (length <= GAP && ends.size > 1) for (const f of run) gap[f] = LANE_GAP;
  }
  return gap;
}


// List the directed edges leaving each node.
function connect(g) {
  const n = g.lon.length, m = g.a.length, start = new Uint32Array(n + 1);
  for (let e = 0; e < m; e++) {
    if (g.way[e] & CAN_FORWARD) start[g.a[e] + 1]++;
    if (g.way[e] & CAN_BACK) start[g.b[e] + 1]++;
  }
  for (let i = 0; i < n; i++) start[i + 1] += start[i];
  const fill = start.slice(), leaving = new Uint32Array(start[n]);
  for (let e = 0; e < m; e++) {
    if (g.way[e] & CAN_FORWARD) leaving[fill[g.a[e]]++] = e * 2;
    if (g.way[e] & CAN_BACK) leaving[fill[g.b[e]]++] = e * 2 + 1;
  }
  g.start = start;
  g.leaving = leaving;
  return g;
}

export const tail = (g, d) => (d & 1 ? g.b[d >> 1] : g.a[d >> 1]);
export const headOf = (g, d) => (d & 1 ? g.a[d >> 1] : g.b[d >> 1]);
export const metres = (g, d) => g.len[d >> 1] / 10;
export const climb = (g, d) => (d & 1 ? g.down : g.up)[d >> 1] / 10;
export const steep = (g, d) => (d & 1 ? g.steepDown : g.steepUp)[d >> 1];
export const steepest = (g, d) => (d & 1 ? g.maxDown : g.maxUp)[d >> 1] / 5;
export const calm = (g, d) => (g.calm[d >> 1] >> (d & 1 ? 2 : 0)) & 3;
export const bikeLane = (g, d) => (g.calm[d >> 1] >> (d & 1 ? 6 : 4)) & 3; // 0 none, 1 painted, 2 separated
export const surface = (g, d) => (g.way[d >> 1] >> 5) & 3;
export const canRide = (g, d) => !!(g.way[d >> 1] & (d & 1 ? CAN_BACK : CAN_FORWARD));
export const isWalk = (g, d) => !!(g.way[d >> 1] & WALK);
export const isBeside = (g, d) => !!(g.way[d >> 1] & BESIDE);
export const isLink = (g, d) => !!(g.way[d >> 1] & LINK);
export const isHeavy = (g, d) => !!(g.way[d >> 1] & HEAVY); // the road itself is busy, whatever the bike lane
/** Away from the road altogether: a path or trail, not a bike lane beside cars. */
export const isPath = (g, d) => calm(g, d) === AWAY && bikeLane(g, d) !== 2;
/** Built or signed for bikes, in fair shape: gravel here is fine for a trailer. */
export const isTrail = (g, d) => !!(g.way[d >> 1] & TRAIL);
/** A street that a signed bike route follows. Files made before this was recorded have none. */
export const isRoute = (g, d) => !!(g.way[d >> 1] & ROUTE);
/** A separated bike lane that the map draws as a path of its own beside the street. */
export const isSeparated = (g, d) => bikeLane(g, d) === 2 || !!(g.way[d >> 1] & SEPARATED);
/** A busy road that is also a fast one, such as the Malahat. Files made before this was recorded have none. */
export const isHighway = (g, d) => !!(g.way[d >> 1] & HIGHWAY);
export const streetName = (g, d) => g.names[g.name[d >> 1]];

/** Points along a directed edge as [lon, lat]. */
export function shape(g, d) {
  const e = d >> 1, points = [[g.lon[g.a[e]] / 1e5, g.lat[g.a[e]] / 1e5]];
  let x = g.lon[g.a[e]], y = g.lat[g.a[e]];
  for (let i = g.geomAt[e]; i < g.geomAt[e + 1]; i += 2) points.push([(x += g.geom[i]) / 1e5, (y += g.geom[i + 1]) / 1e5]);
  return d & 1 ? points.reverse() : points;
}

export const between = (g, p, q) => Math.hypot((p[0] - q[0]) * g.kx, (p[1] - q[1]) * g.ky);

/** The closest place on the network to a point. `allowed(edge)` can rule edges out. */
export function nearest(g, point, allowed = () => true) {
  const px = point[0] * 1e5, py = point[1] * 1e5, sx = g.kx / 1e5, sy = g.ky / 1e5;
  let best = { distance: Infinity };
  for (let e = 0; e < g.a.length; e++) {
    if (!(g.way[e] & 3) || !allowed(e)) continue;
    let x = g.lon[g.a[e]], y = g.lat[g.a[e]];
    if (Math.hypot((x - px) * sx, (y - py) * sy) - g.len[e] / 10 > best.distance) continue;
    for (let i = g.geomAt[e]; i < g.geomAt[e + 1]; i += 2) {
      const dx = g.geom[i] * sx, dy = g.geom[i + 1] * sy, ax = (px - x) * sx, ay = (py - y) * sy;
      const t = Math.max(0, Math.min(1, (ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
      const distance = Math.hypot(ax - t * dx, ay - t * dy);
      if (distance < best.distance) best = { distance, edge: e, index: i, t };
      x += g.geom[i];
      y += g.geom[i + 1];
    }
  }
  return best;
}

/**
 * A copy of the network with each spot added as a point you can start or stop at.
 * Returns the copy and the node number of each spot.
 */
export function withStops(g, spots) {
  const extra = Object.fromEntries(PER_EDGE.map((k) => [k, []]));
  const lon = [], lat = [], height = [], geom = [], geomAt = [], nodes = [];
  const way = g.way.slice(), byEdge = new Map();
  spots.forEach((spot, i) => byEdge.set(spot.edge, [...(byEdge.get(spot.edge) || []), { ...spot, i }]));
  for (const [e, stops] of byEdge) {
    stops.sort((p, q) => p.index - q.index || p.t - q.t);
    way[e] &= ~3; // the pieces below take its place
    let from = g.a[e], x = g.lon[from], y = g.lat[from], length = 0;
    let points = [[x, y]];
    const pieces = [];
    const goTo = (nx, ny) => {
      length += between(g, [x / 1e5, y / 1e5], [nx / 1e5, ny / 1e5]);
      x = nx;
      y = ny;
      points.push([x, y]);
    };
    const cut = (to) => {
      pieces.push({ from, to, points, length });
      from = to;
      points = [[x, y]];
      length = 0;
    };
    for (let i = g.geomAt[e]; i < g.geomAt[e + 1]; i += 2) {
      const [x0, y0] = [x, y], dx = g.geom[i], dy = g.geom[i + 1];
      for (const stop of stops) {
        if (stop.index !== i) continue;
        goTo(x0 + Math.round(dx * stop.t), y0 + Math.round(dy * stop.t));
        nodes[stop.i] = g.lon.length + lon.length;
        lon.push(x);
        lat.push(y);
        cut(nodes[stop.i]);
      }
      goTo(x0 + dx, y0 + dy);
    }
    cut(g.b[e]);
    const total = pieces.reduce((sum, piece) => sum + piece.length, 0) || 1;
    let done = 0;
    for (const piece of pieces) {
      for (const k of PER_EDGE) extra[k].push(g[k][e]);
      const last = extra.a.length - 1, share = piece.length / total;
      extra.a[last] = piece.from;
      extra.b[last] = piece.to;
      for (const k of ['len', 'up', 'down', 'steepUp', 'steepDown']) extra[k][last] = Math.round(g[k][e] * share);
      piece.points.slice(1).forEach((p, i) => geom.push(p[0] - piece.points[i][0], p[1] - piece.points[i][1]));
      geomAt.push(g.geom.length + geom.length);
      done += share;
      if (piece.to >= g.lon.length) height[piece.to - g.lon.length] = Math.round(g.height[g.a[e]] * (1 - done) + g.height[g.b[e]] * done);
    }
  }
  const join = (a, b) => {
    const out = new a.constructor(a.length + b.length);
    out.set(a);
    out.set(b, a.length);
    return out;
  };
  const copy = { ...g, lon: join(g.lon, lon), lat: join(g.lat, lat), height: join(g.height, height),
    flags: join(g.flags, lon.map(() => 0)), geom: join(g.geom, geom), geomAt: join(g.geomAt, geomAt) };
  for (const k of PER_EDGE) copy[k] = join(k === 'way' ? way : g[k], extra[k]);
  return { graph: connect(copy), nodes };
}
