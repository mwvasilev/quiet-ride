// Turn-by-turn directions for a ride, and following a rider along it. No page or map code here, so it can be tested alone.
import { tail, metres, shape, streetName, isPath, isLink, isHeavy, surface, GRAVEL, ROUGH } from './graph.js';
import { look } from './finder.js';

const DEG = 180 / Math.PI;
const LOOK = 15; // metres either side of a corner used to judge how sharp it is, so kerb cuts and jogs don't count
const TURN = 35, SHARP = 120, FORK = 45;

/** Degrees from one direction to another, -180 to 180. Right is positive. */
export const swing = (from, to) => ((((to - from + 180) % 360) + 360) % 360) - 180;

const flat = ([, lat]) => ({ kx: 111320 * Math.cos(lat / DEG), ky: 110574 });
const bearing = (f, p, q) => Math.atan2((q[0] - p[0]) * f.kx, (q[1] - p[1]) * f.ky) * DEG;
const gap = (f, p, q) => Math.hypot((q[0] - p[0]) * f.kx, (q[1] - p[1]) * f.ky);

/** The point `far` metres along the line from points[i], forwards (step 1) or back (step -1). */
function walk(f, points, i, step, far) {
  for (let k = i; points[k + step]; k += step) {
    const m = gap(f, points[k], points[k + step]);
    if (m >= far) return points[k].map((v, c) => v + ((points[k + step][c] - v) * far) / m);
    far -= m;
  }
  return points[step > 0 ? points.length - 1 : 0];
}

/**
 * The corners where a rider has to choose, for a path and the points that finder's line() gives for it.
 * Each is { index, turn, street, path }: where in points, degrees (right is positive, 180 is turn around),
 * the name of the way it leads onto, and whether that is a path.
 */
export function directions(g, path, points) {
  const f = flat(points[0]), roads = new Uint8Array(g.lon.length);
  for (let e = 0; e < g.a.length; e++) if (g.way[e] & 3) { roads[g.a[e]]++; roads[g.b[e]]++; }

  const corners = [];
  let index = 0;
  path.forEach((d, i) => {
    if (i) {
      const back = path[i - 1] ^ 1, node = tail(g, d);
      const come = bearing(f, walk(f, points, index, -1, LOOK), points[index]);
      const turn = d === back ? 180 : swing(come, bearing(f, points[index], walk(f, points, index, 1, LOOK)));
      let choose = d === back || (roads[node] > 2 && Math.abs(turn) >= TURN);
      for (let k = g.start[node]; !choose && k < g.start[node + 1]; k++) {
        const other = g.leaving[k];
        if (other === d || other === back || isLink(g, other)) continue;
        const s = shape(g, other), fork = swing(come, bearing(f, s[0], walk(f, s, 0, 1, LOOK)));
        // Another way on that is about as straight as ours. Going straight past a side road is not a choice.
        choose = Math.abs(fork) < FORK && Math.abs(turn) > 8 && Math.abs(fork) < Math.abs(turn) + 15;
      }
      if (choose) corners.push({ index, turn, i, last: index });
    }
    index += shape(g, d).length - 1;
  });

  // Corners closer together than LOOK are one junction, judged by the way in and the way out.
  const steps = [];
  const length = (from, to) => points.slice(from + 1, to + 1).reduce((sum, p, k) => sum + gap(f, points[from + k], p), 0);
  for (const c of corners) {
    const before = steps.at(-1);
    if (before && c.turn !== 180 && before.turn !== 180 && length(before.last, c.index) < LOOK) {
      Object.assign(before, { i: c.i, last: c.index, joined: true });
      before.turn = swing(bearing(f, walk(f, points, before.index, -1, LOOK), points[before.index]),
        bearing(f, points[c.index], walk(f, points, c.index, 1, LOOK)));
    } else steps.push(c);
  }
  return steps.filter((s) => !s.joined || Math.abs(s.turn) >= TURN).map((s) => {
    let street = '', far = 0;
    for (let k = s.i; k < path.length && far < 40 && !street; far += metres(g, path[k++])) street = streetName(g, path[k]);
    return { index: s.index, turn: Math.round(s.turn), street, path: isPath(g, path[s.i]) };
  });
}

/** Put stops, as { index, name }, among the steps of a ride. A turn made at a stop becomes one step with it. */
export function withCalls(steps, points, stops) {
  const at = measure(points), out = [...steps];
  for (const { index, name } of stops) {
    if (index === points.length - 1) continue;
    const k = out.findIndex((s) => s.index >= index), turn = out[k];
    if (turn && !turn.stop && at[turn.index] - at[index] < LOOK) out[k] = { ...turn, stop: name };
    else out.splice(k < 0 ? out.length : k, 0, { index, turn: 0, street: '', path: false, stop: name, only: true });
  }
  return out;
}

/** Metres from the start to each point of a line. */
export function measure(points) {
  const f = flat(points[0]), at = [0];
  for (let i = 1; i < points.length; i++) at.push(at[i - 1] + gap(f, points[i - 1], points[i]));
  return at;
}
export const slice = (points, from, to) => points.slice(from, to + 1);

/**
 * The ride as stretches of one street and one kind of road, in order and without gaps:
 * { from, to } places in points, level as in look(), street, surface ('', 'gravel' or 'rough'),
 * heavy when the road itself is busy, and vehicles and year of the highest traffic count, or 0.
 */
export function roadsAlong(g, path) {
  const out = [];
  let index = 0;
  for (const d of path) {
    const last = out.at(-1), kind = surface(g, d), [vehicles, year] = g.count[d >> 1] ? g.counts[g.count[d >> 1] - 1] : [0, 0];
    const here = { from: index, to: index += shape(g, d).length - 1, level: look(g, d), street: streetName(g, d),
      surface: kind === GRAVEL ? 'gravel' : kind === ROUGH ? 'rough' : '', heavy: isHeavy(g, d), vehicles, year };
    const nameless = !here.street && metres(g, d) < 40; // a junction, usually
    if (last && ['level', 'surface', 'heavy'].every((k) => last[k] === here[k]) && (nameless || last.street === here.street)) {
      last.to = here.to;
      if (vehicles > last.vehicles) Object.assign(last, { vehicles, year });
    } else out.push(here);
  }
  return out;
}

/** The stretch closest to a spot, as { road, metres, distance }. Where a ride retraces itself, the one still to come after `along`. */
export function roadNear({ points, roads }, spot, along = 0) {
  const f = flat(points[0]), at = measure(points);
  let best = null;
  for (const road of roads) {
    for (let i = road.from + 1; i <= road.to; i++) {
      const [p, q] = [points[i - 1], points[i]], dx = (q[0] - p[0]) * f.kx, dy = (q[1] - p[1]) * f.ky;
      const x = (spot[0] - p[0]) * f.kx, y = (spot[1] - p[1]) * f.ky, t = Math.max(0, Math.min(1, (x * dx + y * dy) / (dx * dx + dy * dy || 1)));
      const distance = Math.hypot(x - t * dx, y - t * dy), cost = distance + (at[i] < along ? 5 : 0);
      if (!best || cost < best.cost - 0.01) best = { cost, distance, road, metres: at[road.to] - at[road.from] };
    }
  }
  return best;
}

/** What to do at a corner or a stop, in words. */
export function say({ stop, only, ...step }) {
  if (!stop) return corner(step);
  const turn = only ? '' : corner(step);
  return `Stop at ${stop}${turn && `, then ${turn[0].toLowerCase()}${turn.slice(1)}`}`;
}
function corner({ turn, street, path }) {
  const size = Math.abs(turn), side = turn < 0 ? 'left' : 'right';
  if (size > 165) return 'Turn around';
  const move = size < TURN ? `Keep ${side}` : size > SHARP ? `Sharp ${side}` : `Turn ${side}`;
  return `${move}${street ? ` onto ${street}` : path ? ' onto the path' : ''}`;
}

// ------------------------------------------------------------------ following

const NEAR = 30;          // metres from the line that still count as on it, more when the GPS is unsure
const AHEAD = 400, BEHIND = 60; // how far along the ride to look from the last known place
const MISSES = 3;         // fixes off the line before saying so, or before jumping to another part of the ride
const MOVING = 1.2;       // metres a second; below this the GPS heading is noise

/**
 * Follows a rider along a ride. Call update({ at, accuracy, heading, speed }) for each GPS fix. It returns
 *   on        whether they are on the ride    started   whether they ever have been
 *   along     metres ridden, left             backwards whether they are riding it the wrong way
 *   next, then  the next two steps, each with `away` in metres
 *   spot      the closest point of the ride   distance  metres to it
 *   course    which way the ride goes here    done      whether it is finished
 *   at(i)     metres from the start to points[i]
 */
export function follow({ points, steps }, along = 0) {
  const f = flat(points[0]), at = measure(points);
  const total = at.at(-1);
  let started = along > 0, misses = started ? 0 : MISSES, wrong = 0, on = false;

  // The best place on the ride between two distances. Rides cross and retrace themselves, so being near is not
  // enough: prefer segments that go the rider's way, then ones just ahead of the last known place.
  const match = (fix, from, to, local) => {
    const moving = fix.speed > MOVING && Number.isFinite(fix.heading);
    let best = null;
    for (let i = 1; i < points.length; i++) {
      if (at[i] < from || at[i - 1] > to || at[i] === at[i - 1]) continue;
      const [p, q] = [points[i - 1], points[i]], dx = (q[0] - p[0]) * f.kx, dy = (q[1] - p[1]) * f.ky;
      const x = (fix.at[0] - p[0]) * f.kx, y = (fix.at[1] - p[1]) * f.ky;
      const t = Math.max(0, Math.min(1, (x * dx + y * dy) / (dx * dx + dy * dy)));
      const place = at[i - 1] + t * (at[i] - at[i - 1]), distance = Math.hypot(x - t * dx, y - t * dy);
      const course = bearing(f, p, q), against = moving && Math.abs(swing(fix.heading, course)) > 120, step = place - along;
      const cost = distance + (against ? 20 : 0) + (local ? (step < 0 ? -0.06 : 0.02) * step : 0);
      if (!best || cost < best.cost) best = { cost, along: place, distance, course, against, spot: [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])] };
    }
    return best;
  };

  return {
    total,
    update(fix) {
      const near = Math.max(NEAR, Math.min(60, fix.accuracy || 0));
      let here = match(fix, along - BEHIND, along + AHEAD, true);
      if (here && here.distance <= near) misses = 0;
      else if (++misses >= MISSES) {
        here = match(fix, 0, total, false);
        if (here.distance <= near) misses = 0;
      }
      if (!misses) {
        along = here.along;
        started = on = true;
        wrong = here.against ? wrong + 1 : 0;
      } else if (misses >= MISSES) on = false;
      const ahead = steps.filter((s) => at[s.index] > along + 3).slice(0, 2).map((s) => ({ ...s, away: at[s.index] - along }));
      return { on, started, along, left: total - along, backwards: on && wrong >= MISSES, next: ahead[0], then: ahead[1],
        spot: here.spot, distance: here.distance, course: here.course, done: on && total - along < 20, at: (index) => at[index] };
    },
  };
}

const AGREE = 45;  // degrees; a GPS heading this close to the ride's own is taken as riding along it
const PICKED = 30; // degrees the phone has to turn at a stop before the map turns with it
const WOBBLE = 6;  // degrees of compass wobble to ignore

/**
 * Works out which way the rider faces, in degrees from north, or null when nothing says.
 * GPS knows only while moving. At a stop the last direction holds, until the phone itself is clearly turned:
 * a compass on a handlebar can be well off, so it is not trusted for small changes.
 */
export function facing() {
  let held = null, atStop = null, turned = false, last = null;
  return (fix, now, compass) => {
    if (fix.speed > MOVING && Number.isFinite(fix.heading)) {
      held = now.on && Math.abs(swing(fix.heading, now.course)) < AGREE ? now.course : fix.heading;
      atStop = null;
      turned = false;
      return (last = held);
    }
    if (compass !== null) {
      atStop ??= compass;
      if (held !== null && Math.abs(swing(atStop, compass)) > PICKED) turned = true;
      if (held === null || turned) {
        if (last === null || Math.abs(swing(last, compass)) > WOBBLE) last = compass;
        return last;
      }
    }
    return held ?? (now.on ? now.course : null);
  };
}
