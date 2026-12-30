// Does the heavy work away from the page, so the map never stutters.
import { loadGraph, isPath, streetName, metres, nearest } from './graph.js';
import { moreRides, markOf, line, network } from './finder.js';
import { directions, withCalls, roadsAlong } from './turns.js';
import { titleFor, titleBy } from './places.js';

let next, asked; // the rides for the last plan, three at a time, and that plan
let graph, places, latest, coming; // coming: the roads being loaded, before their places are here too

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
    if (!data.others) next = moreRides(graph, asked = data.ask);
    const { id } = data, ask = asked, found = next();
    if (found.problem) return postMessage({ id, ...found });
    const rides = found.rides.map((ride) => {
      const drawn = line(found.graph, ride.path);
      ride.trails = new Map();
      for (const d of ride.path) {
        const name = streetName(found.graph, d);
        if (name && isPath(found.graph, d)) ride.trails.set(name, (ride.trails.get(name) || 0) + metres(found.graph, d));
      }
      const stops = ride.stops.map((s) => ({ ...s, name: ask.names[s.i] }));
      const title = stops.length ? titleBy(stops.map((s) => s.name), !ask.end) : titleFor(ride, drawn.points, places, { start: ask.start, end: ask.end, loop: !ask.end });
      const { path, trails, notes, ...rest } = ride;
      return { ...rest, ...drawn, stops, mark: ride.known ? null : markOf(found.graph, path), steps: withCalls(directions(found.graph, path, drawn.points), drawn.points, stops), roads: roadsAlong(found.graph, path), title, notes: notes.map(({ ids, ...note }) => note) };
    });
    postMessage({ id, rides, tooShort: found.tooShort, tooMuchGravel: found.tooMuchGravel, round: found.round, fromStart: found.fromStart, fromEnd: found.fromEnd, stopGaps: found.stopGaps });
  } catch (error) {
    postMessage({ id: data.id, problem: 'broken', detail: String(error && error.stack) });
  }
};
