// A ride as a link. There is no server, so the link holds the ride itself: a few points along it, close enough together that the
// shortest way from each to the next is the ride. Whoever opens it has the same road map, and gets every street, turn and hill back.
//
// It goes after the # of the address, which browsers never send to a website, nor to GoatCounter:
//   #ride=<region>.<bike>.<numbers><check>
import { tail, headOf, metres, shape, nearest, withStops } from './graph.js';
import { Heap } from './finder.js';

const VERSION = 1, KEY = '#ride=';
const LOOP = 1, NO_START = 2, NO_END = 4; // what the link says about the ride

// ------------------------------------------------------------------ leaving out where a ride starts or ends

const CELL = 500, HIDE = 600, LEAST = 1500; // metres

/**
 * The middle of the circle to leave out around a place. It is not the place itself, or the cut ends of a few rides would point at it:
 * the map is cut in squares, moved by a secret that stays on the phone, and it is the middle of the place's square. So every ride
 * from one place is cut by the same circle, and the place is anywhere in the middle of it, 250 m or more from the edge.
 */
export function hidingPlace(g, [lon, lat], secret) {
  const middle = (metres, shift) => (Math.floor(metres / CELL - shift) + 0.5 + shift) * CELL;
  return [middle(lon * g.kx, secret[0]) / g.kx, middle(lat * g.ky, secret[1]) / g.ky];
}

/** The part of a path to share: { path, skipped } with how many edges came off the front, or null if too little is left. */
export function cut(g, path, { start, end }, secret) {
  const at = (v) => [g.lon[v] / 1e5, g.lat[v] / 1e5], nodes = [tail(g, path[0]), ...path.map((d) => headOf(g, d))];
  const outside = (hidden) => {
    const middle = hidingPlace(g, at(hidden), secret);
    return (v) => Math.hypot((at(v)[0] - middle[0]) * g.kx, (at(v)[1] - middle[1]) * g.ky) > HIDE;
  };
  const from = start ? nodes.findIndex(outside(nodes[0])) : 0, to = end ? nodes.findLastIndex(outside(nodes.at(-1))) : nodes.length - 1;
  const left = from < 0 ? [] : path.slice(from, to), length = (list) => list.reduce((sum, d) => sum + metres(g, d), 0);
  return (start || end) && length(left) < Math.min(LEAST, length(path)) ? null : { path: left, skipped: from };
}

// ------------------------------------------------------------------ the shortest way between two points

/** The shortest ways from a point, worked out only as far as asked. Returns a function that gives the edge that leads to a node. */
function ways(g, from) {
  const best = new Map([[from, 0]]), via = new Map(), closed = new Set(), heap = new Heap();
  heap.push(0, from);
  return (to) => {
    while (!closed.has(to) && heap.keys.length) {
      const v = heap.pop();
      if (closed.has(v)) continue;
      closed.add(v);
      for (let i = g.start[v]; i < g.start[v + 1]; i++) {
        const d = g.leaving[i], w = headOf(g, d), far = best.get(v) + g.len[d >> 1];
        if (closed.has(w) || far >= (best.get(w) ?? Infinity)) continue;
        best.set(w, far);
        via.set(w, d);
        heap.push(far, w);
      }
    }
    return via.get(to);
  };
}

/** The path through some nodes in turn, as one list for each part, or null when there is no way. */
function through(g, nodes) {
  const parts = [];
  for (let i = 1; i < nodes.length; i++) {
    const via = ways(g, nodes[i - 1]), part = [];
    for (let v = nodes[i]; v !== nodes[i - 1]; v = tail(g, part.at(-1))) {
      const d = via(v);
      if (d === undefined) return null;
      part.push(d);
    }
    parts.push(part.reverse());
  }
  return parts;
}

const REACH = 60; // metres a point may be from any road, before the map has changed too much to use

/** Find points, in 1e-5 degrees, on the road map. One that is not where roads meet is added to a copy of it. */
function place(network, points) {
  const key = ([x, y]) => x * 4e7 + y, wanted = new Map(points.map((p) => [key(p), -1]));
  for (let v = 0; v < network.lon.length; v++) {
    const k = key([network.lon[v], network.lat[v]]);
    if (wanted.get(k) === -1 && network.start[v] < network.start[v + 1]) wanted.set(k, v);
  }
  const nodes = points.map((p) => wanted.get(key(p))), loose = points.flatMap((_, i) => (nodes[i] < 0 ? [i] : []));
  if (!loose.length) return { graph: network, nodes };
  const spots = loose.map((i) => nearest(network, points[i].map((v) => v / 1e5)));
  if (spots.some((s) => s.distance > REACH)) return null;
  const { graph, nodes: added } = withStops(network, spots);
  loose.forEach((i, k) => { nodes[i] = added[k]; });
  return { graph, nodes };
}

/**
 * The points that hold a path. `network` is the region's road map, g the copy of it that the path is on, and `keep` the places in
 * the path, counted in edges, that have to be points: the stops. Each is { at, i }, with i for how many edges come before it.
 * No other point that was added to the copy is used, except where the ride turns around at one, and never one in `secret`:
 * that is the start or the end that is being left out.
 */
function hold(network, g, path, keep, secret) {
  const nodes = [tail(g, path[0]), ...path.map((d) => headOf(g, d))], base = network.lon.length;
  const spot = (v) => [g.lon[v], g.lat[v]], count = new Map(nodes.map((v) => [String(spot(v)), 0]));
  for (let v = 0; v < base; v++) { const k = String([g.lon[v], g.lat[v]]); if (count.has(k)) count.set(k, count.get(k) + 1); }
  const turns = path.flatMap((d, i) => (i && d === (path[i - 1] ^ 1) && nodes[i] >= base ? [i] : []));
  const fixed = new Set([0, path.length, ...keep, ...turns].filter((i) => !secret.includes(nodes[i])));
  const length = (graph, edges) => edges.reduce((sum, d) => sum + metres(graph, d), 0);
  const usable = (i) => fixed.has(i) || (nodes[i] < base && count.get(String(spot(nodes[i]))) === 1);
  const whole = (i) => ({ i, at: spot(nodes[i]) });
  // A point part of the way along an edge, for one that is not the shortest way between its own ends.
  const along = (i) => {
    const s = shape(g, path[i]), k = s.length >> 1;
    return { i: i + 0.5, at: (s.length > 2 ? s[k] : s[0].map((v, c) => (v + s[1][c]) / 2)).map((v) => Math.round(v * 1e5)) };
  };
  const points = [whole(0)];
  for (let i = 0; i < path.length;) {
    const via = ways(g, nodes[i]);
    let far = i, last = i;
    while (far < path.length && nodes[far + 1] !== nodes[i] && via(nodes[far + 1]) === path[far]) {
      far++;
      if (usable(far)) last = far;
      if (fixed.has(far)) break;
    }
    if (last === i) { points.push(along(i)); last = i + 1; while (!usable(last)) last++; }
    points.push(whole(last));
    i = last;
  }
  // Read it back, and add a point wherever that gives another way.
  for (let round = 0; round < 12; round++) {
    const placed = place(network, points.map((p) => p.at)), parts = placed && through(placed.graph, placed.nodes);
    if (!parts) return null;
    const joints = (graph, edges) => edges.map((d) => headOf(graph, d)).filter((v) => v < base).join(), extra = [];
    parts.forEach((part, k) => {
      const from = Math.floor(points[k].i), to = Math.ceil(points[k + 1].i), mine = path.slice(from, to);
      if (from !== points[k].i || to !== points[k + 1].i) return; // half an edge
      if (joints(g, mine) === joints(placed.graph, part) && Math.abs(length(g, mine) - length(placed.graph, part)) < 2 + part.length * 0.2) return;
      let middle = (from + to) >> 1;
      while (middle > from && !usable(middle)) middle--;
      extra.push(middle > from ? whole(middle) : along(from));
    });
    if (!extra.length) return Math.abs(length(g, path) - length(placed.graph, parts.flat())) < 5 + path.length * 0.05 ? points : null;
    points.push(...extra);
    points.sort((p, q) => p.i - q.i);
  }
  return null;
}

// ------------------------------------------------------------------ numbers and words as letters

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const number = (n) => { // five bits to a letter, and the sixth says that more follow. Below zero is odd.
  let v = n < 0 ? -2 * n - 1 : 2 * n, out = '';
  for (; v >= 32; v = Math.floor(v / 32)) out += LETTERS[32 + (v % 32)];
  return out + LETTERS[v];
};
// Letters and digits only, since some apps leave a dash or a dot at the end out of a link.
const check = (text) => [...text].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 1296, 7).toString(36).padStart(2, '0');

function reader(text) {
  let at = 0;
  const next = () => {
    let v = 0, step = 1;
    for (;;) {
      const digit = LETTERS.indexOf(text[at++] || '?');
      if (digit < 0) throw new Error('The link ends too soon');
      v += (digit % 32) * step;
      if (digit < 32) return v % 2 ? -(v + 1) / 2 : v / 2;
      step *= 32;
    }
  };
  return next;
}

// ------------------------------------------------------------------ links

/**
 * What goes after the address, or null if a ride can't be held.
 * ride: { region, bike, path, stops }, with stops as { name, edges }: how many edges of the path come before it.
 * hidden: { start, end }, whether each was left out. secret: the nodes that were.
 */
export function toLink(network, g, { region, bike, path, stops, loop, hidden, secret = [] }) {
  const points = hold(network, g, path, stops.map((s) => s.edges), secret);
  if (!points) return null;
  const out = [VERSION, (loop ? LOOP : 0) + (hidden.start ? NO_START : 0) + (hidden.end ? NO_END : 0),
    Math.round(path.reduce((sum, d) => sum + metres(g, d), 0) / 10), points.length];
  let [x, y] = [0, 0];
  for (const { at } of points) { out.push(at[0] - x, at[1] - y); [x, y] = at; }
  out.push(stops.length);
  for (const { name, edges } of stops) {
    const letters = [...name].slice(0, 60).map((c) => c.codePointAt(0));
    out.push(points.findIndex((p) => p.i === edges), letters.length, ...letters);
  }
  const body = `${region}.${bike}.${out.map(number).join('')}`;
  return `${KEY}${body}${check(body)}`;
}

export const isLink = (hash) => hash.startsWith(KEY);

/** Read a link: { region, bike, loop, hidden, metres, points, stops } with stops as { name, point }, or null if it is broken. */
export function readLink(hash) {
  const text = hash.slice(KEY.length).trim(), body = text.slice(0, -2), [region, bike, numbers] = body.split('.');
  if (!isLink(hash) || !numbers || check(body) !== text.slice(-2)) return null;
  try {
    const next = reader(numbers);
    if (next() !== VERSION) return null;
    const flags = next(), length = next() * 10, points = [];
    let [x, y] = [0, 0];
    for (let n = next(); n > 0; n--) points.push([x += next(), y += next()]);
    const stops = Array.from({ length: next() }, () => ({ point: next(), name: String.fromCodePoint(...Array.from({ length: next() }, next)) }));
    if (points.length < 2 || stops.some((s) => !points[s.point])) return null;
    return { region, bike, loop: !!(flags & LOOP), hidden: { start: !!(flags & NO_START), end: !!(flags & NO_END) }, metres: length, points, stops };
  } catch { return null; }
}

/** The ride in a link, on the road map: { graph, path, stops } with stops as nodes, or null when the map no longer has a way. */
export function fromLink(network, { points, stops }) {
  const placed = place(network, points), parts = placed && through(placed.graph, placed.nodes);
  return parts && { graph: placed.graph, path: parts.flat(), stops: stops.map((s) => placed.nodes[s.point]) };
}
