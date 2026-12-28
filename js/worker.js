// Does the heavy work away from the page, so the map never stutters.
import { loadGraph, isPath, streetName, metres } from './graph.js';
import { findRides, line, network } from './finder.js';
import { directions, roadsAlong } from './turns.js';
import { titleFor } from './places.js';

let graph, places;

onmessage = async ({ data }) => {
  try {
    if (data.load) {
      [graph, places] = await Promise.all([loadGraph(data.load.graph), fetch(data.load.places).then((r) => r.json())]);
      postMessage({ ready: true });
      return;
    }
    if (data.network) {
      // As files, because the map's own worker reads them from there without holding up the page.
      const { streets, rest } = network(graph), file = (features) => URL.createObjectURL(new Blob([JSON.stringify({ type: 'FeatureCollection', features })], { type: 'application/geo+json' }));
      return postMessage({ id: data.id, streets: file(streets), rest: file(rest) });
    }
    const { ask, id } = data, found = findRides(graph, ask);
    if (found.problem) return postMessage({ id, problem: found.problem });
    const rides = found.rides.map((ride) => {
      const drawn = line(found.graph, ride.path);
      ride.trails = new Map();
      for (const d of ride.path) {
        const name = streetName(found.graph, d);
        if (name && isPath(found.graph, d)) ride.trails.set(name, (ride.trails.get(name) || 0) + metres(found.graph, d));
      }
      const title = titleFor(ride, drawn.points, places, { start: ask.start, end: ask.end, loop: !ask.end });
      const { path, trails, notes, ...rest } = ride;
      return { ...rest, ...drawn, steps: directions(found.graph, path, drawn.points), roads: roadsAlong(found.graph, path), title, notes: notes.map(({ ids, ...note }) => note) };
    });
    postMessage({ id, rides, tooShort: found.tooShort, tooMuchGravel: found.tooMuchGravel, fromEnd: found.fromEnd });
  } catch (error) {
    postMessage({ id: data.id, problem: 'broken', detail: String(error && error.stack) });
  }
};
