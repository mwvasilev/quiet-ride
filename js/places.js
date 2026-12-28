// Search for somewhere to ride to. The lists are downloaded once and searched on the phone,
// so nothing typed here is sent anywhere.
import { index, find, suggest } from './addr.js';

const plain = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f'’.]/g, '');
const ORDER = ['Town', 'Neighbourhood', 'Park', 'Beach', 'Lake'];

export function placeSearch(places, addresses) {
  const streets = index(addresses || []);
  const list = places.map(([name, kind, lon, lat, size]) => ({ name, kind, at: [lon, lat], size, words: plain(name) }));
  return (query, near) => {
    const q = plain(query.trim());
    if (q.length < 2) return [];
    if (/^\d/.test(q)) {
      const hits = suggest(streets, query, 6);
      return (hits.length ? hits : find(streets, query)?.near || []).map((a) => ({ name: a.label, kind: 'Address', at: [a.lon, a.lat] }));
    }
    const score = (p) => {
      const i = p.words.indexOf(q);
      if (i < 0) return q.split(/\s+/).every((w) => p.words.includes(w)) ? 6 : 99;
      const start = i === 0 ? 0 : p.words[i - 1] === ' ' ? 2 : 5;
      const rank = ORDER.indexOf(p.kind);
      const far = near ? Math.min(2, Math.hypot(p.at[0] - near[0], (p.at[1] - near[1]) * 1.5) * 8) : 0;
      return start + (p.words === q ? -2 : 0) + (rank < 0 ? 1 : rank * 0.1) + far;
    };
    return list.map((p) => [score(p), p]).filter(([s]) => s < 99).sort((a, b) => a[0] - b[0]).slice(0, 6).map(([, p]) => p);
  };
}

/** A short name for a ride, from the trails it follows and the places it passes. */
export function titleFor(ride, points, places, { start, end, loop }) {
  const metres = (p, q) => Math.hypot((p[0] - q[0]) * 111320 * Math.cos((p[1] * Math.PI) / 180), (p[1] - q[1]) * 110574);
  const trails = [...ride.trails].filter(([, m]) => m > 500).sort((a, b) => b[1] - a[1]).slice(0, 1)
    .map(([name]) => name.replace(/ (Regional|Multi-Use|Waterfront)?\s*(Trail|Path|Pathway|Greenway)$/i, (m) => (m.includes('Regional') ? ' trail' : m)));
  const steps = points.filter((_, i) => i % 3 === 0);
  const passed = [];
  for (const [name, kind, lon, lat, size] of places) {
    if (!(kind === 'Beach' || kind === 'Lake' || (kind === 'Park' && size >= 2))) continue;
    const at = [lon, lat], reach = 60 + Math.min(300, Math.sqrt((size * 1e4) / Math.PI));
    if (metres(at, start) < reach + 250 || (end && metres(at, end) < reach + 250)) continue;
    if (steps.some((p) => metres(p, at) < reach)) passed.push([name, (kind === 'Beach' ? 3 : 1) + Math.log10(size + 1)]);
  }
  // Some trails are also mapped as parks with nearly the same name.
  const root = (name) => plain(name).replace(/ (regional|multi-use|waterfront|trail|path|pathway|greenway|park)\b/g, '');
  const names = [];
  for (const name of [...trails, ...passed.sort((a, b) => b[1] - a[1]).map(([n]) => n)]) {
    if (names.length < 2 && !names.some((n) => root(n) === root(name))) names.push(name);
  }
  if (!names.length) return loop ? 'Neighbourhood loop' : 'By back streets';
  return `${loop ? 'Loop by' : 'By'} ${names.join(' and ')}`;
}
