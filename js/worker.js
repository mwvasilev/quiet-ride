// Does the heavy work away from the page, so the map never stutters.
import { loadGraph, isPath, streetName, metres, nearest, tail, headOf } from './graph.js';
import { moreRides, markOf, line, network, describe, calls, BIKES } from './finder.js';
import { cut, toLink, readLink, fromLink } from './link.js';
import { directions, withCalls, roadsAlong } from './turns.js';
import { titleFor, titleBy } from './places.js';

let next, asked; // the rides for the last plan, three at a time, and that plan
let shown = new Map(), keys = 0; // the paths of those rides, for sharing one
let graph, places, latest, coming; // coming: the roads being loaded, before their places are here too

/** A ride as the page shows it. from: { start, end, names }, with the names of the stops. */
function finish(g, ride, { start, end, names }) {
  const drawn = line(g, ride.path);
  ride.trails = new Map();
  for (const d of ride.path) {
    const name = streetName(g, d);
    if (name && isPath(g, d)) ride.trails.set(name, (ride.trails.get(name) || 0) + metres(g, d));
  }
  const stops = ride.stops.map((s) => ({ ...s, name: names[s.i] }));
  const title = stops.length ? titleBy(stops.map((s) => s.name), !end) : titleFor(ride, drawn.points, places, { start, end, loop: !end });
  const { path, trails, notes, ...rest } = ride;
  return { ...rest, ...drawn, stops, steps: withCalls(directions(g, path, drawn.points), drawn.points, stops), roads: roadsAlong(g, path), title, notes: notes.map(({ ids, ...note }) => note) };
}

/** The ride that a link holds, as whoever opens it sees it, or null when the road map no longer has a way. */
function open(link) {
  const found = fromLink(graph, link);
  if (!found) return null;
  const { graph: g, path } = found, at = (v) => [g.lon[v] / 1e5, g.lat[v] / 1e5];
  const ride = { ...describe(g, path, BIKES[link.bike] || BIKES.regular), stops: calls(g, path, found.stops), labels: ['Shared ride'], off: 0 };
  const done = finish(g, ride, { start: at(tail(g, path[0])), end: link.loop ? null : at(headOf(g, path.at(-1))), names: link.stops.map((s) => s.name) });
  return { ...done, stops: done.stops.map((s, k) => ({ ...s, at: at(found.stops[s.i]), number: k + 1, gap: 0 })), bike: link.bike, loop: link.loop, hidden: link.hidden,
    changed: Math.abs(ride.metres / link.metres - 1) > 0.02 && Math.abs(ride.metres - link.metres) > 50 };
}

onmessage = async ({ data }) => {
  try {
    if (data.load) {
      // Someone may move to another region before this one has arrived. Only the last one asked for counts.
      const { region } = data.load;
      latest = region;
      graph = places = null;
      coming = loadGraph(data.load.graph);
      const loaded = await Promise.all([coming, fetch(data.load.places, { cache: 'no-cache' }).then((r) => r.json())]).catch((error) => error);
      if (latest !== region) return;
      if (loaded instanceof Error) return postMessage({ failed: region, detail: String(loaded.stack) });
      [graph, places] = loaded;
      postMessage({ ready: region });
      return;
    }
    if (data.network) {
      // As files, because the map's own worker reads them from there without holding up the page.
      // The map may be showing another region than the one rides are planned in. Its roads are let go again afterwards.
      const { streets, rest } = network(await (data.network.region === latest ? coming : loadGraph(data.network.graph))), file = (features) => URL.createObjectURL(new Blob([JSON.stringify({ type: 'FeatureCollection', features })], { type: 'application/geo+json' }));
      return postMessage({ id: data.id, streets: file(streets), rest: file(rest) });
    }
    if (data.name) {
      // What to call a spot on the map: the closest street or trail that has a name.
      const { distance, edge } = nearest(graph, data.name, (e) => !!streetName(graph, e * 2));
      return postMessage({ id: data.id, name: distance < 250 ? streetName(graph, edge * 2) : '' });
    }
    if (data.share) {
      // Make a link, then read it back, so that the page shows what it really holds.
      const { graph: g, path, stops } = shown.get(data.share.key), { hidden, secret, region, bike } = data.share;
      const from = tail(g, path[0]), to = headOf(g, path.at(-1)), part = cut(g, path, hidden, secret);
      if (!part) return postMessage({ id: data.id, problem: 'too-short' });
      const link = toLink(graph, g, { region, bike, path: part.path, loop: from === to, hidden, secret: [...(hidden.start ? [from] : []), ...(hidden.end ? [to] : [])],
        stops: stops.map((s) => ({ name: s.name, edges: s.edges - part.skipped })).filter((s) => s.edges > 0 && s.edges <= part.path.length) });
      const ride = link && open(readLink(link));
      return postMessage(ride ? { id: data.id, link, ride } : { id: data.id, problem: 'broken' });
    }
    if (data.open) {
      const ride = open(data.open);
      return postMessage(ride ? { id: data.id, ride } : { id: data.id, problem: 'moved' });
    }
    if (!data.others) shown = new Map();
    if (!data.others) next = moreRides(graph, asked = data.ask);
    const { id } = data, ask = asked, found = next();
    if (found.problem) return postMessage({ id, ...found });
    const rides = found.rides.map((ride) => {
      const mark = ride.known ? null : markOf(found.graph, ride.path), done = finish(found.graph, ride, ask);
      shown.set(++keys, { graph: found.graph, path: ride.path, stops: done.stops });
      return { ...done, mark, key: keys, loop: !ask.end || !!ask.back };
    });
    postMessage({ id, rides, tooShort: found.tooShort, tooMuchGravel: found.tooMuchGravel, round: found.round, fromStart: found.fromStart, fromEnd: found.fromEnd, stopGaps: found.stopGaps });
  } catch (error) {
    postMessage({ id: data.id, problem: 'broken', detail: String(error && error.stack) });
  }
};
