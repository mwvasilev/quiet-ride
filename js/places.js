// Search for somewhere to ride to. The lists are downloaded once and searched on the phone,
// so nothing typed here is sent anywhere.
import { index, find, suggest, unpack, title } from './addr.js';

const plain = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f'’.]/g, '');
// Short and long forms count as the same word.
const SAME = { street: 'st', saint: 'st', avenue: 'ave', road: 'rd', drive: 'dr', mount: 'mt', mountain: 'mt', centre: 'center', ctr: 'center',
  and: '', the: '', of: '', at: '', theatre: 'theater', uvic: 'university victoria', rec: 'recreation',
  ubc: 'university british columbia', sfu: 'simon fraser university', kits: 'kitsilano', childrens: 'children', vgh: 'vancouver general hospital',
  uoft: 'university toronto', tmu: 'toronto metropolitan university', yyz: 'pearson airport', ago: 'art gallery ontario',
  parc: 'park', musee: 'museum', hopital: 'hospital', bibliotheque: 'library', plage: 'beach', marche: 'market', chemin: 'ch', boulevard: 'blvd', boul: 'blvd',
  yow: 'ottawa airport', uottawa: 'university ottawa', byward: 'by ward' };
const split = (s) => plain(s).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').map((w) => SAME[w] ?? w).join(' ').split(' ').filter(Boolean);
const CITY = new Set(['victoria', 'saanich', 'langford', 'sidney', 'sooke', 'colwood', 'esquimalt', 'bc',
  'duncan', 'cowichan', 'crofton', 'chemainus', 'ladysmith', 'nanaimo', 'lantzville',
  'vancouver', 'burnaby', 'richmond', 'surrey', 'delta', 'langley', 'coquitlam', 'westminster',
  'abbotsford', 'chilliwack', 'mission', 'agassiz', 'squamish', 'whistler',
  'toronto', 'etobicoke', 'scarborough', 'york', 'mississauga', 'brampton', 'caledon', 'vaughan', 'markham', 'newmarket', 'aurora', 'pickering', 'ajax', 'whitby',
  'oshawa', 'oakville', 'burlington', 'milton', 'hamilton', 'dundas', 'ancaster', 'on', 'ontario',
  'ottawa', 'gatineau', 'hull', 'aylmer', 'kanata', 'nepean', 'orleans', 'gloucester', 'stittsville', 'manotick', 'rockland', 'arnprior', 'almonte', 'qc']);
// Kinds that cover enough ground for two lists to put them hundreds of metres apart.
const SPREAD = new Set(['Neighbourhood', 'Park', 'Beach', 'Lake', 'Hospital', 'Clinic', 'School', 'University', 'College', 'Attraction', 'Recreation', 'Golf course', 'Airport', 'Farm', 'Trail']);
const ORDER = ['Town', 'Neighbourhood', 'Park', 'Hospital', 'Beach', 'Lake', 'University', 'Museum', 'Library'];

/** Typing mistakes between what was typed and the start of a word; the rest of the word may still be untyped. */
export function slips(typed, word, limit) {
  let before = null, row = Array.from({ length: word.length + 1 }, (_, j) => j);
  for (let i = 1; i <= typed.length; i++) {
    const next = [i];
    for (let j = 1; j <= word.length; j++) {
      let d = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (typed[i - 1] === word[j - 1] ? 0 : 1));
      if (before && j > 1 && typed[i - 1] === word[j - 2] && typed[i - 2] === word[j - 1]) d = Math.min(d, before[j - 2] + 1);
      next.push(d);
    }
    if (Math.min(...next) > limit) return Infinity;
    [before, row] = [row, next];
  }
  return Math.min(...row);
}

// How badly a typed word fits a known one: 0 is the same word, Infinity is no match.
function misfit(typed, word) {
  if (typed === word) return 0;
  if (word.startsWith(typed)) return 0.4;
  if (typed.length < 4 || /\d/.test(typed)) return Infinity;
  if (word.includes(typed)) return 1.5;
  // A wrong first letter is a rare mistake, and allowing it brings in unrelated words.
  if (typed[0] !== word[0]) return Infinity;
  const limit = typed.length < 8 ? 1 : 2, d = slips(typed, word, limit);
  return d <= limit ? 1 + d * 0.7 : Infinity;
}

export function placeSearch(places, addresses) {
  addresses = unpack(addresses || []);
  const streets = index(addresses);
  const words = new Map(); // every word in every name -> its number
  const number = (w) => { if (!words.has(w)) words.set(w, words.size); return words.get(w); };
  const kinds = new Map(); // there are only a few dozen, and a big region has a hundred thousand places
  const typeOf = (kind) => { if (!kinds.has(kind)) kinds.set(kind, { type: split(kind).map(number), typeText: split(kind).join(' ') }); return kinds.get(kind); };
  const entry = ([name, kind, lon, lat, size = 0, street = '', others = '']) => {
    const parts = split(name);
    return { name, kind, at: [lon, lat], size, street, text: parts.join(' '), names: parts.map(number), others: others ? split(others).map(number) : [], ...typeOf(kind) };
  };
  // The two lists overlap, and big places are listed more than once. The first one, with its size, is kept.
  const list = [], same = new Map();
  for (const p of places.map(entry)) {
    const others = same.get(p.text) || [], reach = p.kind === 'Park' || (p.kind === 'Recreation' && / park$/.test(p.text)) ? 0.06 : SPREAD.has(p.kind) ? 0.02 : 0.004;
    const twin = others.find((o) => Math.hypot((o.at[0] - p.at[0]) * 0.66, o.at[1] - p.at[1]) < reach);
    if (twin) {
      if (twin.kind === 'Place') Object.assign(twin, { kind: p.kind, type: p.type });
      // The map pins a big park in its middle, which can be kilometres from any road. The listing is pinned where people arrive.
      if (twin.kind === 'Park' && twin.size > 20 && p.street && !twin.street) twin.at = p.at;
      twin.street ||= p.street;
      continue;
    }
    // A listing with a big park's name and nothing to tell it apart is that park, pinned carelessly.
    if (p.kind === 'Park' && !p.size && others.some((o) => o.kind === 'Park' && o.size > 100)) continue;
    same.set(p.text, [...others, p]);
    list.push(p);
  }
  for (const [street, city, homes] of addresses || []) {
    const [, y, x] = homes.at(homes.length >> 1);
    const name = title(street) === street ? street : street.toLowerCase().replace(/(^|[\s-])[a-z]/g, (c) => c.toUpperCase());
    const side = { E: 'east', W: 'west', N: 'north', S: 'south' }[name.split(' ').find((w) => w.length === 1)]; // "W 10th Ave" is also "West 10th", and "Queen St W" is "Queen Street West"
    list.push(entry([name, 'Street', x / 1e5 - 123.7, 48.3 + y / 1e5, 0, city, side]));
  }

  const cities = new Set(streets.flatMap((r) => split(r.muni)));
  const away = (at, near) => (near ? Math.min(2, Math.hypot(at[0] - near[0], (at[1] - near[1]) * 1.5) * 8) : 0);

  // The best few places, each with a score: lower is better, and scores from two regions can be compared.
  const named = (query, near, loose = false) => {
    const typed = split(query);
    if (typed.length > 1 && ['bc', 'on', 'ontario', 'qc'].includes(typed.at(-1))) typed.pop(); // nobody rides that far
    if (!typed.length) return [];
    const text = typed.join(' ');
    const fits = typed.map((t) => { const row = []; for (const [w, i] of words) row[i] = misfit(t, w); return row; });
    const score = (p) => {
      let sum = 0, missed = 0, hit = 0;
      const used = new Set();
      typed.forEach((t, k) => {
        let best = Infinity, at = -1;
        p.names.forEach((w, i) => { if (!used.has(i) && fits[k][w] < best) { best = fits[k][w]; at = i; } });
        for (const w of p.others) best = Math.min(best, fits[k][w] + 0.5);
        if (best < Infinity) { sum += best; used.add(at); hit++; return; }
        // "hospital" and "cafe" can describe a place without being in its name.
        const kind = Math.min(Infinity, ...p.type.map((w) => fits[k][w]));
        if (kind < 1) { sum += 0.8 + kind; hit += typed.length === 1; } else { missed++; sum += !CITY.has(t) ? 3 : ['bc', 'on', 'ontario', 'qc'].includes(t) || !cities.size || cities.has(t) ? 1 : 4; } // "library vancouver" isn't one in Victoria
      });
      // One word may be wrong, as long as at least two others are right.
      if (missed > 1 || (missed && !loose && hit < (typed.some((t) => CITY.has(t)) ? 1 : 2))) return Infinity;
      if (!hit && (typed.length > 1 || missed)) return Infinity;
      const rank = ORDER.indexOf(p.kind);
      const far = away(p.at, near);
      if (p.typeText === text) return far * 0.6 - 1; // "library" means any library, nearest first
      return sum - Math.min(0.6, Math.log10(p.size + 1) * 0.3) + (p.text === text ? -2 : p.text.startsWith(text) ? -0.5 : 0) + Math.min(0.6, 0.2 * (p.names.length - used.size))
        - (p.kind === 'Town' && p.text === text ? 1 : 0) // a city's name means the city
        + (rank >= 0 ? rank * 0.05 : p.kind === 'Place' || p.kind === 'Street' ? 1 : 0.6) + far * 0.6;
    };
    return list.map((p) => [score(p), p]).filter(([s]) => s < Infinity).sort((a, b) => a[0] - b[0]).slice(0, 6);
  };
  const address = (a) => ({ name: a.label, kind: 'Address', at: [a.lon, a.lat], rank: a.rank });

  const search = (query, near) => searchAll([search], query, near);
  Object.assign(search, { named, away,
    homes: (query) => suggest(streets, query, 6).map(address),
    closest: (query) => (find(streets, query)?.near || []).map(address) });
  return search;
}

/** Search several regions as if they were one. Each has its own index, because they read city names differently. */
export function searchAll(searches, query, near) {
  if (plain(query.trim()).length < 2) return [];
  const each = (look) => searches.flatMap((search) => look(search).map((row) => (Array.isArray(row) ? [row[0], { ...row[1], from: search }] : { ...row, from: search })));
  let homes = [], far = false; // far: no house on such a street has a number near this one
  if (/^\s*\d/.test(query)) {
    homes = each((s) => s.homes(query));
    if (!homes.length) {
      homes = each((s) => s.closest(query));
      far = homes.every((h) => h.rank[0]);
      if (!far) homes = homes.filter((h) => !h.rank[0]); // a number far down a street of that name elsewhere
    }
    // The better match first, then the closer region. Within a region they are in order already.
    if (searches.length > 1) {
      const gap = new Map(searches.map((s) => [s, Math.min(...homes.filter((h) => h.from === s).map((h) => s.away(h.at, near)))]));
      homes.sort((a, b) => a.rank.reduce((d, r, i) => d || r - b.rank[i], 0) || gap.get(a.from) - gap.get(b.from));
    }
  }
  const best = (loose) => each((s) => s.named(query, near, loose)).sort((a, b) => a[0] - b[0]).slice(0, 6).map(([, p]) => p);
  let places = homes.length < 4 || far ? best(false) : []; // some places start with a number too
  if (!homes.length && !places.length) places = best(true);
  // Branches with the same name are told apart by their street.
  const rows = places.map((p) => ({ name: p.name, at: p.at, from: p.from,
    kind: p.street && p.kind !== 'Town' && (p.kind === 'Street' || places.some((o) => o !== p && o.text === p.text)) ? p.street : p.kind }));
  // "17 mile" is the 17 Mile House, not the closest number on Mile End Road.
  const typed = split(query).join(' '), meant = far ? rows.filter((_, i) => places[i].text.startsWith(typed)) : [];
  return [...meant, ...homes, ...rows.filter((r) => !meant.includes(r))].slice(0, 6).map(({ name, kind, at, from }) => (searches.length > 1 ? { name, kind, at, region: searches.indexOf(from) } : { name, kind, at }));
}

/** A short name for a ride that calls at places the rider chose, in order. */
export function titleBy(names, loop) {
  const each = [...new Set(names)], more = each.length - 3;
  const list = more > 0 ? [...each.slice(0, 3), `${more} more`] : each;
  return `${loop ? 'Loop by' : 'By'} ${list.length > 1 ? `${list.slice(0, -1).join(', ')} and ` : ''}${list.at(-1)}`;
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
