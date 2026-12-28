import '../vendor/pmtiles.js';
import { createMap, LEVELS, levelOf } from './map.js';
import { placeSearch } from './places.js';
import { DEFAULTS, BIKES } from './finder.js';
import { toGpx } from './gpx.js';
import { rideScreen } from './ride.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
};
const form = $('plan');

// ------------------------------------------------------------------ words

const distance = (m) => (m < 950 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1)} km`);
const duration = (minutes) => {
  const m = Math.round(minutes), h = Math.floor(m / 60);
  if (!h) return `${m} min`;
  return `${h} h${m % 60 ? ` ${m % 60} min` : ''}`;
};
const share = (part, whole) => {
  const p = (100 * part) / whole;
  return p > 0 && p < 1 ? '<1%' : `${Math.round(p)}%`;
};

// ------------------------------------------------------------------ what the rider asked for

// Choices are remembered on this phone. Places are not.
const SAVED = 'quiet-ride-choices';
const choices = { voice: true, ...DEFAULTS, bike: 'electric-trailer', unit: 'time', minutes: 150, km: 40, ...read() };
const spots = { start: null, end: null }; // { at, name }
let here = null, region, map, ride, search, seed = 1, stretch = false;

function read() {
  try { return JSON.parse(localStorage.getItem(SAVED)) || {}; } catch { return {}; }
}
function save() {
  try { localStorage.setItem(SAVED, JSON.stringify(choices)); } catch { /* private browsing */ }
}

function show() {
  for (const name of ['traffic', 'hills', 'scenic', 'gravel']) {
    const input = form.querySelector(`input[name=${name}][value="${choices[name]}"]`);
    if (input) input.checked = true;
  }
  if (choices.traffic === 2) choices.lane = choices.busy = false;
  for (const name of ['some', 'lane', 'busy', 'rough']) form.elements[name].checked = choices[name];
  $('bike').value = choices.bike;
  $('types-now').textContent = [
    choices.rough ? 'Rough trails too' : 'No rough trails',
    ['no gravel', 'a little gravel', 'gravel is fine'][choices.gravel],
  ].join(', ');
  // One line that says how rides will be chosen; opening it shows the controls.
  $('prefs-now').textContent = [
    ['Some traffic is fine', 'Quiet roads', 'No busy roads'][choices.traffic],
    ['any hills', 'gentle hills', 'flat'][choices.hills],
    ['', 'nice views', 'the prettiest way'][choices.scenic],
    BIKES[choices.bike].name.toLowerCase(),
  ].filter(Boolean).join(', ');
  $('trip').hidden = !spots.end;
  slider();
}

// With somewhere to go, the far left of the slider means "just get there".
function slider() {
  const s = $('slider'), time = choices.unit === 'time', direct = !!spots.end && !stretch;
  const [low, high, step] = time ? [15, 360, 15] : [2, 80, 1];
  Object.assign(s, { min: spots.end ? low - step : low, max: high, step });
  s.value = direct ? s.min : time ? choices.minutes : choices.km;
  $('unit').textContent = time ? 'Use distance' : 'Use time';
  $('amount').textContent = direct ? 'Just get there' : time ? duration(choices.minutes) : `${choices.km} km`;
  s.setAttribute('aria-valuetext', $('amount').textContent);
}

$('slider').addEventListener('input', () => {
  const s = $('slider');
  stretch = !(spots.end && s.value === s.min);
  if (stretch) choices[choices.unit === 'time' ? 'minutes' : 'km'] = +s.value;
  slider();
  save();
});

$('unit').addEventListener('click', () => {
  choices.unit = choices.unit === 'time' ? 'km' : 'time';
  slider();
  save();
});

form.addEventListener('change', ({ target }) => {
  if (target.type === 'checkbox') {
    choices[target.name] = target.checked;
    // "No busy roads" and the busy road switches are the same rule, so they move together.
    if (['lane', 'busy'].includes(target.name)) {
      if (target.checked && choices.traffic === 2) choices.traffic = 1;
      if (!choices.lane && !choices.busy) choices.traffic = 2;
    }
  } else if (target.id === 'bike') choices.bike = target.value;
  else if (['traffic', 'hills', 'scenic', 'gravel'].includes(target.name)) {
    if (target.name === 'traffic' && choices.traffic === 2 && +target.value < 2) choices.lane = choices.busy = true;
    choices[target.name] = +target.value;
  } else return;
  show();
  save();
});

$('prefs').addEventListener('toggle', () => { if ($('prefs').open) $('sheet').scrollTo({ top: $('prefs').offsetTop - 8, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); });

// ------------------------------------------------------------------ start and end

const inside = ([lon, lat]) => region && lon > region.bbox[0] && lon < region.bbox[2] && lat > region.bbox[1] && lat < region.bbox[3];
const say = (message, loud = false) => {
  $('where').textContent = message;
  $('where').classList.toggle('loud', loud);
};

function setSpot(which, spot) {
  spots[which] = spot;
  $(which).value = spot ? spot.name : '';
  form.querySelector(`.clear[data-for=${which}]`).hidden = !spot;
  map.pin(which, spot && spot.at);
  if (which === 'end') stretch = false;
  if (which === 'start' && spot) say('');
  show();
}

function locate() {
  return new Promise((done) => {
    if (!navigator.geolocation) return done('This browser can’t share your location. Type a start or tap the map.');
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      const at = [coords.longitude, coords.latitude];
      if (!inside(at)) return done(`You’re outside ${region.name}, which is all the map covers so far. Type a start or tap the map.`);
      here = at;
      $('start').placeholder = 'Where I am';
      map.pin('me', at);
      done('');
    }, () => done('Your location is off. Allow it in the browser, type a start, or tap the map.'), { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 });
  });
}

$('locate').addEventListener('click', async () => {
  const problem = await locate();
  say(problem);
  if (here && !problem) map.go(here, 15);
});

for (const button of form.querySelectorAll('.clear')) {
  button.addEventListener('click', () => { setSpot(button.dataset.for, null); $(button.dataset.for).focus(); });
}

for (const which of ['start', 'end']) {
  const input = $(which), list = $(`${which}-list`);
  let options = [], active = 0;
  const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); };
  const mark = (i) => {
    active = i;
    [...list.children].forEach((li, k) => li.setAttribute('aria-selected', k === i));
    input.setAttribute('aria-activedescendant', `${which}-${i}`);
    list.children[i]?.scrollIntoView({ block: 'nearest' });
  };
  const choose = (i) => {
    if (!options[i]) return;
    setSpot(which, options[i]);
    close();
    input.blur();
    map.go(spots[which].at, 13);
  };
  input.addEventListener('focus', () => {
    document.body.classList.add('typing');
    $('sheet').scrollTop = 0;
    $('nothing').textContent = '';
    input.select();
  });
  input.addEventListener('input', () => {
    options = search ? search(input.value, spots.start?.at || here) : [];
    list.replaceChildren(...options.map((o, i) => {
      const li = el('li', { id: `${which}-${i}`, role: 'option' }, el('span', { textContent: o.name }), el('small', { textContent: o.kind }));
      li.addEventListener('pointerdown', (event) => event.preventDefault());
      li.addEventListener('click', () => choose(i));
      return li;
    }));
    list.hidden = !options.length;
    input.setAttribute('aria-expanded', String(!!options.length));
    if (options.length) mark(0);
    $('nothing').textContent = !options.length && input.value.trim().length > 2 ? (search ? 'Nothing by that name. Try a street address.' : 'Still loading places…') : '';
    if (!input.value) setSpot(which, null);
  });
  input.addEventListener('keydown', (event) => {
    if (list.hidden) return;
    if (event.key === 'ArrowDown') mark((active + 1) % options.length);
    else if (event.key === 'ArrowUp') mark((active + options.length - 1) % options.length);
    else if (event.key === 'Enter') choose(active);
    else if (event.key === 'Escape') close();
    else return;
    event.preventDefault();
  });
  // Text that was never matched to a place would be ignored silently, so put back what is really set.
  input.addEventListener('blur', () => {
    document.body.classList.remove('typing');
    if (!list.hidden && options.length && input.value !== (spots[which]?.name || '')) choose(active);
    else if (input.value !== (spots[which]?.name || '')) {
      say(`Couldn’t find “${input.value}”. Try another name, or tap the map.`);
      input.value = spots[which]?.name || '';
    }
    close();
  });
}

// Leaving the box brings the map back, where a tap sets the start or the end.
$('on-map').addEventListener('pointerdown', (event) => event.preventDefault());
$('on-map').addEventListener('click', () => {
  const input = document.activeElement;
  input.value = spots[input.id]?.name || '';
  input.dispatchEvent(new Event('input'));
  input.blur();
});

// ------------------------------------------------------------------ finding

const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
const waiting = new Map();
let asked = 0, ready;
const loaded = new Promise((done, fail) => { ready = { done, fail }; });
worker.onmessage = ({ data }) => {
  if (data.ready) return ready.done();
  if (!waiting.has(data.id)) return ready.fail(new Error(data.detail));
  waiting.get(data.id)(data);
  waiting.delete(data.id);
};
const find = async (ask) => {
  await loaded;
  return new Promise((done) => {
    waiting.set(++asked, done);
    worker.postMessage({ ask, id: asked });
  });
};

const PROBLEMS = {
  'start-far': 'There’s no road or path you can use within 400 m of the start. Move the start, or allow more road types.',
  'end-far': 'There’s no road or path you can use within 400 m of where you’re going. Pick somewhere close by, or allow more road types.',
  'no-quiet-way': 'There’s no way that keeps to those road types. “Mostly quiet” usually finds one: it takes a busy road only where there’s no good way around. Allowing a little gravel helps too.',
  'no-way': 'No ride found from here. Try another start, or allow more road types.',
  'same-place': 'That’s where you are already. Clear “To” for a loop.',
  broken: 'Something went wrong finding a ride. Reload the page and try again.',
};

let rides = [], chosen = 0;

async function run() {
  const button = $('find');
  button.disabled = true;
  if ($('more')) $('more').disabled = true;
  button.textContent = 'Finding rides…';
  try {
    if (!spots.start) {
      const problem = await locate();
      if (problem && !here) return back(problem);
    }
    const start = spots.start?.at || here, end = spots.end?.at || null;
    const long = !end || stretch;
    const answer = await find({ start, end, back: !!end && form.elements.trip.value === 'back', bike: choices.bike, seed,
      minutes: long && choices.unit === 'time' ? choices.minutes : 0, km: long && choices.unit === 'km' ? choices.km : 0,
      prefs: Object.fromEntries(Object.keys(DEFAULTS).map((k) => [k, choices[k]])) });
    if (answer.problem) {
      if (answer.detail) console.error(answer.detail);
      return back(PROBLEMS[answer.problem]);
    }
    rides = answer.rides;
    const missed = long && !answer.tooShort && Math.abs(rides[0].off) > 0.15;
    message([
      answer.tooShort && 'It can’t be done in that. These are the best ways there.',
      missed && `Nothing quite that long fits here. The closest is ${choices.unit === 'time' ? duration(rides[0].seconds / 60) : distance(rides[0].metres)}.`,
      answer.tooMuchGravel && 'More than a quarter of this is gravel. There was no way with less.',
    ].filter(Boolean).join(' '));
    form.hidden = true;
    $('results').hidden = $('change').hidden = false;
    $('locate').hidden = true;
    $('sheet').scrollTop = 0;
    pick(0, true);
  } catch (error) {
    console.error(error);
    back('The road map didn’t load. Check your connection and reload the page.');
  } finally {
    button.disabled = false;
    if ($('more')) $('more').disabled = false;
    button.textContent = 'Find rides';
  }
}

function message(words) {
  $('message').hidden = !words;
  $('message').textContent = words;
}

function back(problem = '') {
  form.hidden = false;
  $('results').hidden = $('change').hidden = true;
  $('locate').hidden = false;
  say(problem, true);
  if (problem) $('sheet').scrollTop = 0;
  rides = [];
  map.draw([], 0);
}

for (const [id, bike] of Object.entries(BIKES)) $('bike').append(el('option', { value: id, textContent: bike.name }));

form.addEventListener('submit', (event) => { event.preventDefault(); seed = 1; run(); });
$('change').addEventListener('click', () => back());

// ------------------------------------------------------------------ showing rides

function pick(i, fit = false) {
  chosen = i;
  $('cards').replaceChildren(...rides.map((r, k) => {
    const card = el('button', { type: 'button', onclick: () => pick(k) }, el('b', { textContent: duration(r.seconds / 60) }),
      el('span', { textContent: r.labels[0] || (k ? 'Another way' : 'Best fit') }));
    card.setAttribute('role', 'radio');
    card.setAttribute('aria-checked', k === i);
    return card;
  }));
  detail(rides[i]);
  map.draw(rides, i, fit);
}

$('cards').addEventListener('keydown', (event) => {
  const move = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
  if (!move) return;
  pick((chosen + move + rides.length) % rides.length);
  $('cards').children[chosen].focus();
});

function detail(r) {
  const looks = [r.by[0], r.by[1], r.by[2], r.busyLane, r.by[3] - r.busyLane], shown = [0, 0, 0];
  looks.forEach((m, i) => { shown[levelOf(i)] += m; });
  const mix = el('div', { className: 'mix' }), key = el('div', { className: 'key' });
  mix.setAttribute('aria-hidden', 'true');
  shown.forEach((m, i) => {
    if (m <= 1) return;
    mix.append(el('div', { className: `lv${i}`, style: `flex:${m} 1 0;min-width:3px` }));
    key.append(el('span', {}, el('i', { className: `lv${i}` }), `${share(m, r.metres)} ${LEVELS[i].name}`));
  });
  const loose = r.gravel + r.rough, notes = headsUp(r), counted = r.road ? Math.round((100 * r.counted) / r.road) : 100;
  const fold = (title, ...inside) => el('details', { className: 'fold' }, el('summary', { textContent: title }), ...inside);
  $('detail').replaceChildren(...[
    el('h2', { textContent: r.title }),
    el('p', { className: 'fine', textContent: [distance(r.metres), `${Math.round(r.up)} m up`, loose >= 15 && `${distance(loose)} ${r.rough ? 'rough or gravel' : 'gravel'}`].filter(Boolean).join(', ') }),
    mix, key,
    el('div', { className: 'actions' }, el('button', { type: 'button', className: 'main', id: 'go', textContent: 'Start ride', onclick: () => ride.start(r) })),
    el('div', { className: 'after' }, download(r),
      el('button', { type: 'button', className: 'quiet', id: 'more', textContent: 'Other ideas', onclick: () => { seed++; run(); } })),
    notes.length ? fold('Heads up', ...notes) : null,
    fold('Hills', hill(r)),
    fold('Roads and how sure this is',
      el('p', { className: 'fine', textContent: `${['away from cars', 'on quiet streets', 'on streets with some traffic', 'on busy roads with a painted lane', 'on busy roads with no lane']
        .map((name, i) => (looks[i] > 1 ? `${share(looks[i], r.metres)} ${name}` : '')).filter(Boolean).join(', ')}.` }),
      el('p', { className: 'fine', textContent: `Traffic was counted on ${counted}% of the streets here, some of it years ago. The rest is estimated from the kind of road. `
        + (r.unknownStreet > 50 ? `Nobody has recorded the surface of ${distance(r.unknownStreet)} of the streets. ` : '')
        + `The time is an estimate for ${BIKES[choices.bike].name.toLowerCase().replace(/^/, 'a ').replace('a electric', 'an electric')}: ${BIKES[choices.bike].speed} km/h on the flat, slower uphill, no stops for snacks. Roadworks and closures aren’t here.` })),
  ].filter(Boolean));
}

// One line for each kind of thing to know about, which opens to show where. Worst first.
function headsUp(r) {
  const kinds = [
    ['rough', 'Rough trail', () => 'Dirt or single track. Check that bikes are allowed'],
    ['busy', 'Busy road, no bike lane', traffic],
    ['lane', 'Busy road, painted bike lane', traffic],
    ['crossing', 'Crossing with no lights', (n) => (n.marked ? 'Marked crossing' : 'No marked crossing on the map')],
    ['steep', 'Steep climb', (n) => `Up to ${Math.round(n.grade)}%`],
    ['gravel', 'Gravel', () => ''],
    ['gate', 'Narrow gate', () => 'May be tight with a trailer'],
    ['walk', 'Walk the bike', () => 'A footpath link'],
    ['unknown', 'Path with no surface recorded', () => 'It may be gravel'],
  ];
  return kinds.map(([kind, title, more]) => {
    const list = r.notes.filter((n) => (n.kind === 'busy' && n.lane ? 'lane' : n.kind) === kind).sort((a, b) => b.metres - a.metres);
    if (!list.length) return null;
    const metres = list.reduce((sum, n) => sum + n.metres, 0), places = `${list.length} ${list.length > 1 ? 'places' : 'place'}`;
    const worst = kind === 'steep' ? `, up to ${Math.round(Math.max(...list.map((n) => n.grade)))}%` : '';
    return el('details', { className: 'note' },
      el('summary', {}, el('i', { className: `dot k-${kind}` }), el('span', {}, title), el('span', { textContent: metres ? distance(metres) + worst : places })),
      el('ul', {}, ...list.map((n) => el('li', {}, el('button', { type: 'button', onclick: () => map.fit(n.points || [n.at], 16) },
        el('span', {}, n.street || (kind === 'crossing' ? 'Busy road' : 'Unnamed stretch'), el('small', { textContent: more(n) })),
        el('span', { textContent: n.metres ? distance(n.metres) : '' }))))));
  }).filter(Boolean);
}

const traffic = (n) => (n.vehicles ? `About ${(Math.round(n.vehicles / 100) * 100).toLocaleString('en-CA')} vehicles a day, counted ${n.year}` : 'Traffic estimated from the kind of road');

function hill(r) {
  const w = 360, h = 54, heights = r.profile.map(([, y]) => y), low = Math.min(...heights), high = Math.max(low + 30, ...heights);
  const points = r.profile.map(([x, y]) => `${((x / r.metres) * w).toFixed(1)},${(h - 4 - ((y - low) / (high - low)) * (h - 8)).toFixed(1)}`);
  const box = el('div');
  box.innerHTML = `<svg class="hill" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="Height along the ride"><path d="M0,${h}L${points.join('L')}L${w},${h}Z" fill="#cfe0d8"/><path d="M${points.join('L')}" fill="none" stroke="#0f5c46" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`;
  box.append(el('p', { className: 'fine', textContent: `${Math.round(r.up)} m of climbing, between ${Math.round(low)} and ${Math.round(Math.max(...heights))} m above the sea.${r.steep >= 30 ? ` ${distance(r.steep)} is steeper than 6%.` : ' None of it steeper than 6%.'}` }));
  return box;
}

function download(r) {
  const name = `${r.title}, ${distance(r.metres)}`;
  const button = el('button', { type: 'button', className: 'quiet', id: 'gpx', textContent: 'Save as a GPX file' });
  button.addEventListener('click', () => {
    const url = URL.createObjectURL(new Blob([toGpx(name, r.points)], { type: 'application/gpx+xml' }));
    const link = el('a', { href: url, download: `${name.replace(/[^\w .-]+/g, '')}.gpx` });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  });
  return button;
}

// ------------------------------------------------------------------ start up

const json = (url) => fetch(url).then((r) => { if (!r.ok) throw new Error(url); return r.json(); });

(async () => {
  [region] = await json('data/regions.json'); // one region so far; with more, choose the one the phone is in
  map = await createMap(region, {
    onPick: (which, at) => { if (form.hidden) back(); setSpot(which, { at, name: 'Spot on the map' }); },
    onChoose: (i) => pick(i),
  });
  ride = rideScreen({ map, distance, duration,
    voice: { get: () => choices.voice, set: (on) => { choices.voice = on; save(); } },
    onEnd: () => (rides.length ? pick(chosen, true) : map.draw([], 0)) });
  const unfinished = ride.unfinished();
  if (unfinished) {
    $('resume').hidden = false;
    $('carry-on').onclick = () => { $('resume').hidden = true; unfinished.carryOn(); };
    $('drop').onclick = () => { $('resume').hidden = true; unfinished.forget(); };
  }
  show();
  const absolute = (path) => new URL(path, document.baseURI).href;
  worker.postMessage({ load: { graph: absolute(region.graph), places: absolute(region.places) } });
  const [places, businesses, addresses] = await Promise.all([json(region.places), json(region.businesses).catch(() => []), json(region.addresses).catch(() => [])]);
  search = placeSearch([...places, ...businesses], addresses);
  // Without a location, the From box asks for a start. No need to say more until they look for a ride.
  const problem = await locate();
  if (here && $('ride').hidden) map.go(here, 13);
  else if (!spots.start) $('start').placeholder = 'Type a start or tap the map';
  if (problem.startsWith('You’re outside')) say(problem);
})().catch((error) => { console.error(error); say('The map didn’t load. Check your connection and reload the page.'); });
