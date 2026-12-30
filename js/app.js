import '../vendor/pmtiles.js';
import { createMap, KINDS } from './map.js';
import { DEFAULTS, BIKES } from './finder.js';
import { toGpx } from './gpx.js';
import { rideScreen, underWay } from './ride.js';
import { directionsList } from './directions.js';
import { menu } from './menu.js';
import { storm, hushStorm } from './storm.js';
import { isLink, readLink } from './link.js';
import { place, elsewhere } from './place.js';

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

// Choices are remembered on this phone. Places are not, only which rides were shown (see remember()).
const SAVED = 'quiet-ride-choices', SHOWN = 'quiet-ride-shown', LAST = `quiet-ride-region${place.keys}`;
const choices = { voice: true, ...DEFAULTS, bike: 'electric-trailer', unit: 'time', minutes: 150, km: 40, range: false, ranges: {}, ...read() };
// "No busy roads" used to rule out painted bike lanes too. Now that is a choice of its own, which starts switched on.
if (choices.version !== 2) Object.assign(choices, { version: 2, lane: true });
const spots = { start: null, end: null }; // { at, name }
let stops = []; // the same, for places to call at on the way, in any order
const MOST_STOPS = 8;
const AREA = document.documentElement.dataset.region; // the region this page is for. The front page has none
let picked = !!AREA; // did they say where to ride? Then where the phone is doesn't change it
let away = null; // the page for where the phone is, when that is not this one
let here = null, regions = [], region, map, ride, list, stretch = false;

function read() {
  try { return JSON.parse(localStorage.getItem(SAVED)) || {}; } catch { return {}; }
}
function lastRegion() {
  try { return localStorage.getItem(LAST); } catch { return null; }
}
function save() {
  try { localStorage.setItem(SAVED, JSON.stringify(choices)); } catch { /* private browsing */ }
}

// Metal mode is the dark look. Everyone starts in lemon, whatever their phone's setting, until they pick metal: with the
// button at the foot of the panel on a wide screen, or on a phone by tapping the logo, which has the other mode's name on it.
const look = () => (choices.look === 'metal' ? 'metal' : 'lemon');
const findLabel = () => (look() === 'metal' ? 'Summon rides' : 'Find rides');
function dress() {
  const metal = look() === 'metal';
  document.documentElement.dataset.look = look();
  document.querySelector('meta[name=theme-color]').content = metal ? '#0d0c0c' : '#ffd91a';
  const other = metal ? 'Lemon mode' : 'Metal mode';
  for (const button of document.querySelectorAll('.look')) button.querySelector('span').textContent = other;
  $('brand').setAttribute('aria-label', `Lemon Squeezy. Change to ${other.toLowerCase()}`);
  if (!$('find').disabled) $('find').textContent = findLabel();
  map?.look(look());
}
function changeLook() {
  const next = look() === 'metal' ? 'lemon' : 'metal';
  choices.look = next;
  save();
  dress();
  // The opening screen again, in the new look.
  const hello = $('hello');
  hello.hidden = true;
  hello.querySelector('.storm')?.remove();
  hello.className = 'again';
  void hello.offsetWidth; // so that it starts from the beginning
  hello.hidden = false;
  if (next === 'metal') storm(hello);
  else hushStorm();
}
$('hello').addEventListener('click', () => $('hello').classList.add('skip'));
for (const button of document.querySelectorAll('.look')) button.addEventListener('click', changeLook);
dress();

let menus = []; // functions that bring each menu's button up to date
function show() {
  for (const name of ['traffic', 'hills', 'scenic', 'gravel']) form.elements[name].value = choices[name];
  if (choices.traffic === 2) choices.busy = false;
  for (const name of ['some', 'lane', 'busy', 'rough']) form.elements[name].checked = choices[name];
  $('bike').value = choices.bike;
  $('trip').hidden = !spots.end;
  slider();
}

/** With somewhere to go, is the ride just the way there, and not as long as they set? */
const isDirect = () => !!(spots.end || stops.length) && !stretch;

// With somewhere to go, the ride is no longer than it needs to be until they set a time or a distance.
function slider() {
  const s = $('slider'), time = choices.unit === 'time', direct = isDirect(), somewhere = !!spots.end || !!stops.length;
  const [low, high, step] = LIMITS[choices.unit];
  Object.assign(s, { min: low, max: high, step });
  const most = $('most'), [from, to] = span();
  Object.assign(most, { min: low, max: high, step, hidden: !choices.range });
  s.value = from;
  most.value = to;
  $('track').style.setProperty('--low', (from - low) / (high - low));
  $('track').style.setProperty('--high', (to - low) / (high - low));
  $('track').hidden = $('amount').hidden = direct;
  $('pace').classList.toggle('loop', !somewhere);
  $('pace').options[0].hidden = !somewhere;
  $('pace').value = direct ? 'direct' : choices.unit + (choices.range ? '-range' : '');
  $('amount').textContent = asked();
  s.setAttribute('aria-label', choices.range ? 'At least' : 'How long');
  s.setAttribute('aria-valuetext', asked([from, from]));
  most.setAttribute('aria-valuetext', asked([to, to]));
  const back = form.elements.trip.value === 'back';
  $('whole').textContent = !spots.end || direct ? '' : back ? `${asked()} in all, there and back` : `${asked()} one way, ending there`;
  for (const refresh of menus) refresh();
}

const LIMITS = { time: [15, 360, 15], km: [2, 80, 2] }; // least, most and step
/** The least and the most time or distance asked for. They are the same unless it is a range. */
function span() {
  const { unit } = choices, one = choices[unit === 'time' ? 'minutes' : 'km'];
  return choices.range ? choices.ranges[unit] : [one, one];
}
/** That in words. */
function asked([low, high] = span()) {
  if (choices.unit !== 'time') return low === high ? `${low} km` : `${low} to ${high} km`;
  if (low === high) return duration(low);
  if (high < 60) return `${low} to ${high} min`;
  return low % 60 || high % 60 ? `${duration(low)} to ${duration(high)}`.replace(/( h \d+) min/g, '$1') : `${low / 60} to ${high / 60} hours`;
}

$('slider').addEventListener('input', () => {
  if (choices.range) return drag(0);
  choices[choices.unit === 'time' ? 'minutes' : 'km'] = +$('slider').value;
  slider();
  save();
});
$('most').addEventListener('input', () => drag(1));
/** Move one end of the range. The ends push each other along, and stay a step apart. */
function drag(end) {
  const [low, high, step] = LIMITS[choices.unit], pair = [...span()];
  pair[end] = end ? Math.max(low + step, +$('most').value) : Math.min(high - step, +$('slider').value);
  pair[1 - end] = end ? Math.min(pair[0], pair[1] - step) : Math.max(pair[1], pair[0] + step);
  choices.ranges = { ...choices.ranges, [choices.unit]: pair };
  slider();
  save();
}

/** Set a unit, and whether it is a range. Going from one to the other keeps about the same length. */
function setUnit(unit, range) {
  const key = unit === 'time' ? 'minutes' : 'km', [low, high, step] = LIMITS[unit], one = choices[key], pair = choices.ranges[unit];
  const within = pair && one >= pair[0] && one <= pair[1];
  if (range && !within) {
    const loose = unit === 'time' ? 30 : 10;
    choices.ranges = { ...choices.ranges, [unit]: [Math.max(low, one - loose), Math.min(high, one + loose)] };
  } else if (!range && choices.range && !within && pair) choices[key] = Math.round((pair[0] + pair[1]) / 2 / step) * step;
  Object.assign(choices, { unit, range });
}

$('pace').addEventListener('change', () => {
  stretch = $('pace').value !== 'direct';
  const [unit, range] = $('pace').value.split('-');
  if (stretch) setUnit(unit, !!range);
  slider();
  save();
});
$('trip').addEventListener('change', slider);

form.addEventListener('change', ({ target }) => {
  if (target.type === 'checkbox') {
    choices[target.name] = target.checked;
    // "No busy roads" and the switch for busy roads with no lane are the same rule, so they move together.
    if (target.name === 'busy') choices.traffic = target.checked ? Math.min(choices.traffic, 1) : 2;
  } else if (target.id === 'bike') choices.bike = target.value;
  else if (['traffic', 'hills', 'scenic', 'gravel'].includes(target.name)) {
    if (target.name === 'traffic' && choices.traffic === 2 && +target.value < 2) choices.busy = true;
    choices[target.name] = +target.value;
  } else return;
  show();
  save();
});

function roadTypes(open) {
  $('types').hidden = !open;
  $('roads').setAttribute('aria-expanded', open);
}
$('roads').addEventListener('click', () => roadTypes($('types').hidden));

// The sheet is only as tall as what is in it, so the map gets the rest.
new ResizeObserver(() => {
  if (!form.offsetHeight || document.body.classList.contains('typing')) return;
  const extra = $('resume').hidden ? 0 : $('resume').offsetHeight + 12;
  document.documentElement.style.setProperty('--plan', `${form.offsetHeight + extra}px`);
}).observe(form);

// ------------------------------------------------------------------ start and end

/** Is a spot in a region? That is its box, or the area drawn inside the box when there is one. */
const inside = ([lon, lat], { bbox, area } = region) => lon > bbox[0] && lon < bbox[2] && lat > bbox[1] && lat < bbox[3]
  && (!area || area.reduce((odd, [ax, ay], i) => {
    const [bx, by] = area[(i + 1) % area.length];
    return (ay > lat) !== (by > lat) && lon < ((bx - ax) * (lat - ay)) / (by - ay) + ax ? !odd : odd;
  }, false));
const OUTSIDE = 'You’re outside';
const covered = () => regions.map((r) => r.name).join(', ').replace(/, ([^,]*)$/, ' and $1');
const regionAt = (at) => regions.find((r) => inside(at, r));
const say = (message, loud = false) => {
  $('where').textContent = message;
  if (away && message.startsWith(OUTSIDE)) $('where').append(' ', el('a', { href: away.page, textContent: `Open the ${away.name} map`, onclick: () => { choices.page = away.id; save(); } }));
  $('where').classList.toggle('loud', loud);
};

const cleared = (lost) => `Rides can’t cross between regions yet, so ${lost.length > 1 ? 'the rest of the plan' : `“${lost[0].name}”`} was cleared.`;

function setSpot(which, spot) {
  if (which === 'via') return addStop(spot);
  // The map has more than one region, with no roads kept between them, so a spot in another one starts a new plan there.
  const other = which === 'start' ? 'end' : 'start', home = spot && regionAt(spot.at);
  if (spot && !home) return say(`There are no rides there yet, only the map. Rides cover ${covered()}.`, true);
  const lost = home && home !== region ? [spots[other], ...stops].filter(Boolean) : [];
  if (home && home !== region) useRegion(home);
  spots[which] = spot;
  $(which).value = spot ? spot.name : '';
  form.querySelector(`.clear[data-for=${which}]`).hidden = !spot;
  map.pin(which, spot && spot.at);
  if (which === 'end') stretch = !spot;
  if (spot) {
    say(lost.length ? cleared(lost)
      : which === 'end' && !spots.start && here && !inside(here) ? `Now type a start in ${region.name}. Rides can’t cross between regions yet.` : '');
  }
  show();
}

// ------------------------------------------------------------------ stops on the way

function addStop(spot) {
  $('via').value = '';
  if (stops.length >= MOST_STOPS) return say(`${MOST_STOPS} stops is the most for one ride.`);
  if (stops.some((s) => String(s.at) === String(spot.at))) return;
  const home = regionAt(spot.at);
  if (!home) return say(`There are no rides there yet, only the map. Rides cover ${covered()}.`, true);
  const lost = home !== region ? [spots.start, spots.end, ...stops].filter(Boolean) : [];
  if (home !== region) useRegion(home);
  if (!stops.length && !spots.end) stretch = true; // the loop keeps the length that is on the slider
  const stop = { ...spot };
  if (spot.name === ON_MAP) {
    stop.naming = send({ name: spot.at }).then(({ name }) => { if (name) stop.name = name; showStops(); }).catch(() => {});
  }
  setStops([...stops, stop]);
  say(lost.length ? cleared(lost) : '');
}

function setStops(next) {
  stops = next;
  showStops();
  show();
}

function showStops() {
  $('stops').replaceChildren(...stops.map((stop) => {
    const button = el('button', { type: 'button', onclick: () => setStops(stops.filter((s) => s !== stop)) }, el('span', { textContent: stop.name }), el('i', { textContent: '×', ariaHidden: 'true' }));
    button.setAttribute('aria-label', `Remove the stop at ${stop.name}`);
    return button;
  }));
  $('add-stop').hidden = stops.length >= MOST_STOPS;
  typeStop(!$('via').hidden);
  if (form.hidden && rides.length) return; // the ride's own order is on the map
  map.stops(stops);
}

/** Show the box for typing a stop, or the stops there are. */
function typeStop(on) {
  $('via').hidden = !on;
  $('stops').hidden = on;
  $('by').hidden = !on && !stops.length;
}
$('add-stop').addEventListener('click', () => {
  typeStop(true);
  document.body.classList.add('typing'); // moves the box to the top before an iPhone looks where it is
  $('via').focus({ preventScroll: true });
});

/** Plan in this region from now on. Its roads and places are downloaded the first time. */
function useRegion(next) {
  if (region === next) return;
  region = next;
  for (const which of ['start', 'end']) if (spots[which] && !inside(spots[which].at)) setSpot(which, null);
  setStops(stops.filter((s) => inside(s.at)));
  $('start').placeholder = here && inside(here) ? 'Where I am' : 'Type a start or tap the map';
  try { localStorage.setItem(LAST, region.id); } catch { /* private browsing */ }
  load();
}

function locate() {
  return new Promise((done) => {
    if (!navigator.geolocation) return done('This browser can’t share your location. Type a start or tap the map.');
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      const at = [coords.longitude, coords.latitude];
      const home = regionAt(at);
      away = home ? null : elsewhere(at);
      if (!home) return done(`${OUTSIDE} the areas covered so far: ${covered()}. Type a start or tap the map.`);
      here = at;
      map.pin('me', at);
      // A region with no button on the first screen can't be picked there, so being in one still counts.
      const offered = document.querySelector(`.areas [data-region=${home.id}]`);
      if (home !== region && !(picked && offered) && !spots.start && !spots.end) useRegion(home);
      if (inside(at)) $('start').placeholder = 'Where I am';
      done('');
    }, () => done('Your location is off. Allow it in the browser, type a start, or tap the map.'), { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 });
  });
}

$('locate').addEventListener('click', async () => {
  picked = false;
  const problem = await locate();
  say(problem);
  if (here && !problem) map.go(here, 15);
});

for (const button of form.querySelectorAll('.clear')) {
  button.addEventListener('click', () => setSpot(button.dataset.for, null));
}

const ON_MAP = 'Spot on the map';

// Tap once on the map to set the start, the end or a stop.
function pickOnMap(which) {
  $('picking-what').textContent = which === 'start' ? 'Tap the map where you’ll start' : which === 'via' ? 'Tap the map where you want to stop' : 'Tap the map where you want to go';
  $('picking').hidden = false;
  document.body.classList.add('picking');
  $('locate').hidden = true;
  map.picking((at) => { stopPicking(); setSpot(which, { at, name: ON_MAP }); showSpots(); });
}

// Keep the whole plan in view once the sheet is back.
function showSpots() {
  const ends = [spots.start?.at || here, spots.end?.at, ...stops.map((s) => s.at)].filter(Boolean);
  if (ends.length) map.fit(ends, 15);
}

function stopPicking() {
  $('picking').hidden = true;
  document.body.classList.remove('picking');
  $('locate').hidden = false;
  map.picking(null);
}
$('picking-stop').addEventListener('click', stopPicking);

// One search covers every region. The one in use is loaded first, the others once someone starts to search.
const searcher = new Worker(new URL('./search-worker.js', import.meta.url), { type: 'module' });
const refresh = {}, answers = {};
let settling = null; // settling: text left in a box that is still being looked up
const loadSearch = (r) => {
  const full = (path) => new URL(path, document.baseURI).href;
  searcher.postMessage({ load: { id: r.id, places: full(r.places), businesses: full(r.businesses), addresses: full(r.addresses) } });
};
searcher.onmessage = ({ data }) => {
  if (data.loaded) {
    if (data.failed) {
      console.error(data.failed);
      say(`The places in ${regions.find((r) => r.id === data.loaded).name} didn’t load. Check your connection and reload the page.`);
    }
    for (const again of Object.values(refresh)) again();
    return;
  }
  answers[data.box](data);
};
/** Look something up for one of the boxes. Only the last thing asked for each box is answered. */
function lookUp(box, query, near, done) {
  answers[box] = done;
  searcher.postMessage({ box, query, near });
}

for (const which of ['start', 'end', 'via']) {
  const input = $(which), list = $(`${which}-list`);
  let rows = [], active = -1, pressing = false;
  let places = [], answered = null, loading = false, leaving = null; // places: what was found for the text in `answered`
  const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); };
  const mark = (i) => {
    active = i;
    [...list.children].forEach((li, k) => li.setAttribute('aria-selected', k === i));
    if (i < 0) return input.removeAttribute('aria-activedescendant');
    input.setAttribute('aria-activedescendant', `${which}-${i}`);
    list.children[i].scrollIntoView({ block: 'nearest' });
  };
  const finish = () => {
    pressing = false;
    close();
    input.blur();
    document.body.classList.remove('typing');
    if (which === 'via') typeStop(false);
  };
  const choose = (i) => {
    const row = rows[i];
    if (!row) return;
    if (row.act) input.value = spots[which]?.name || '';
    finish();
    if (row.act) return row.act();
    setSpot(which, row);
    map.go(row.at, 13);
  };
  // Many places share a name, so say how far off each one is.
  const away = (o) => {
    if (o.region && o.region !== region.id) return regions.find((r) => r.id === o.region).name;
    const from = spots.start?.at || here;
    if (!from || which === 'start') return '';
    const km = Math.hypot((o.at[0] - from[0]) * 111.32 * Math.cos((from[1] * Math.PI) / 180), (o.at[1] - from[1]) * 110.57);
    return km < 1 ? '' : `${Math.round(km)} km`;
  };
  const isKnown = () => !!spots[which] && input.value === spots[which].name;
  const suggest = () => {
    const typed = input.value.trim();
    if (!typed || isKnown()) { places = []; answered = typed; loading = false; return draw(); }
    draw(); // what was found for the last letters stays until the answer comes
    const other = spots[which === 'start' ? 'end' : 'start']?.at;
    lookUp(which, typed, other || here || region.center, (answer) => {
      if (input.value.trim() !== typed) return;
      places = answer.rows;
      answered = typed;
      loading = answer.loading;
      if (leaving) { active = 0; return leave(); }
      if (!pressing && document.activeElement === input && !list.hidden) draw(); // never swap a row from under a finger
    });
  };
  refresh[which] = () => { if (leaving || (document.activeElement === input && !list.hidden)) suggest(); };
  const draw = () => {
    const typed = input.value.trim(), fresh = answered === typed;
    const before = active > 0 && rows[active];
    rows = [...places,
      !typed && which === 'start' && here && inside(here) ? { name: 'Where I am', act: () => setSpot('start', null) } : null,
      { name: 'Choose on the map', act: () => pickOnMap(which) }].filter(Boolean);
    const note = typed.length < 3 || isKnown() || !fresh ? '' : loading ? 'Still loading places…' : places.length ? '' : 'Nothing by that name. Try a street address.';
    list.replaceChildren(...rows.map((o, i) => {
      const li = el('li', { id: `${which}-${i}`, role: 'option', className: o.act ? 'act' : '' }, el('span', { textContent: o.name }), o.kind ? el('small', { textContent: [o.kind, away(o)].filter(Boolean).join(', ') }) : null);
      li.addEventListener('click', () => choose(i));
      return li;
    }), ...(note ? [el('li', { className: 'none', textContent: note })] : []));
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    const same = before ? rows.findIndex((o) => o.name === before.name && String(o.at) === String(before.at)) : -1;
    mark(same >= 0 ? same : places.length ? 0 : -1);
  };
  // A phone may take the focus away before the tap on a row counts, so the list stays until the finger is up.
  list.addEventListener('pointerdown', (event) => { pressing = true; event.preventDefault(); });
  for (const type of ['pointerup', 'pointercancel']) {
    window.addEventListener(type, () => { if (pressing) setTimeout(() => { pressing = false; if (document.activeElement !== input) settle(); }, 350); });
  }
  // An iPhone works out how far to shift the page from where the box is when it gets the focus, so move the box up first.
  let touched = null;
  input.addEventListener('touchstart', (event) => { touched = event.touches[0]; }, { passive: true });
  input.addEventListener('touchend', (event) => {
    const up = event.changedTouches[0];
    if (document.activeElement === input || !touched || Math.hypot(up.clientX - touched.clientX, up.clientY - touched.clientY) > 10) return;
    event.preventDefault();
    document.body.classList.add('typing');
    input.focus({ preventScroll: true });
  });
  input.addEventListener('focus', () => {
    document.body.classList.add('typing');
    $('sheet').scrollTop = 0;
    steady();
    leaving?.done();
    for (const r of regions) loadSearch(r);
    input.select();
    suggest();
  });
  input.addEventListener('input', () => {
    if (!input.value && spots[which]) setSpot(which, null);
    suggest();
  });
  input.addEventListener('keydown', (event) => {
    if (list.hidden) return;
    if (event.key === 'ArrowDown') mark((active + 1) % rows.length);
    else if (event.key === 'ArrowUp') mark((active + rows.length) % rows.length === active ? rows.length - 1 : (active - 1 + rows.length) % rows.length);
    else if (event.key === 'Enter') active >= 0 && answered === input.value.trim() ? choose(active) : input.blur(); // settle() looks up what the rows don't show yet
    else if (event.key === 'Escape') close();
    else return;
    event.preventDefault();
  });
  // Text that was never matched to a place would be ignored silently, so take the best match or put back what is really set.
  const settle = () => {
    document.body.classList.remove('typing');
    if (which === 'via') typeStop(false);
    if (list.hidden) return;
    close();
    if (!region || input.value === (spots[which]?.name || '')) return;
    let done;
    const before = settling;
    settling = new Promise((resolve) => { done = resolve; }).then(() => before);
    leaving = { done: () => { leaving = null; done(); } };
    leave();
  };
  // Take the row that was on top, once it is known for the text as it was left.
  const leave = () => {
    if (answered !== input.value.trim()) return;
    if (!places.length && loading) return say('Still loading places…');
    const { done } = leaving, best = places[Math.max(0, active)] || places[0];
    if (best) {
      setSpot(which, best);
      map.go(best.at, 13);
    } else {
      say(`Couldn’t find “${input.value}”. Try another name, or choose it on the map.`);
      input.value = spots[which]?.name || '';
    }
    done();
  };
  input.addEventListener('blur', () => { if (!pressing) settle(); });
}

// Undo any scrolling a phone does for its keyboard, and follow what is left of it.
function steady() {
  if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
  document.body.scrollTop = 0;
  const v = window.visualViewport;
  if (!v || v.scale > 1.01) return; // zoomed in by hand
  document.documentElement.style.setProperty('--pan', `${Math.round(v.offsetTop)}px`);
  document.documentElement.style.setProperty('--seen', `${Math.round(v.height)}px`);
}
for (const type of ['resize', 'scroll']) {
  window.visualViewport?.addEventListener(type, steady);
  window.addEventListener(type, steady);
}
// A tap on the map puts the search away.
$('map').addEventListener('pointerdown', () => { if (document.body.classList.contains('typing')) document.activeElement.blur(); }, true);

// ------------------------------------------------------------------ finding

const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
const waiting = new Map();
let question = 0, ready, loaded;
worker.onmessage = ({ data }) => {
  if (data.ready || data.failed) {
    if ((data.ready || data.failed) === region.id) data.ready ? ready.done() : ready.fail(new Error(data.detail));
    return;
  }
  waiting.get(data.id)(data);
  waiting.delete(data.id);
};
const json = (url) => fetch(url, { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error(url); return r.json(); });

/** Download the region's roads for the worker, and its places for the search. */
function load() {
  const wanted = region, absolute = (path) => new URL(path, document.baseURI).href;
  ready?.done(); // anyone waiting for the last region waits for this one instead
  loaded = new Promise((done, fail) => { ready = { done, fail }; });
  // The roads come first, because a ride needs them and the search lists are nearly as big. Tapping a search box loads the lists at once.
  loaded.catch(() => {}).then(() => { if (region === wanted) loadSearch(wanted); }); // run() reports a failure
  worker.postMessage({ load: { region: wanted.id, graph: absolute(wanted.graph), places: absolute(wanted.places) } });
}

const ask = (message) => new Promise((done) => {
  waiting.set(++question, done);
  worker.postMessage({ ...message, id: question });
});
/** Ask about the region in use, once it is here. */
const send = async (message) => {
  for (let now = null; now !== loaded;) await (now = loaded);
  return ask(message);
};
const find = (ask) => send({ ask });

const PROBLEMS = {
  'start-far': ({ distance: m }) => `The closest road or path to the start is ${distance(m)} away. Move the start.`,
  'end-far': ({ distance: m }, to) => `The closest road or path to ${to} is ${distance(m)} away. Pick somewhere nearer to one.`,
  'cut-off': ({ distance: m }, to) => `The map has no way to ${to} by bike, whatever you allow. The closest you can get is ${distance(m)} away.`,
  island: (_, to) => `There’s no road from here to ${to}. It’s across the water, and rides don’t take ferries.`,
  'no-way': (_, to) => to ? `There’s no way to ${to} from here, whatever you allow.` : 'There’s no loop from here, whatever you allow. Try another start.',
  'same-place': () => 'That’s where you are already. Clear “To” for a loop.',
  broken: () => 'Something went wrong finding a ride. Reload the page and try again.',
  blocked: ({ ways }, to) => {
    const needs = ways.map((w) => w.needs.map(({ type, metres: m, street }) => `${m ? `about ${distance(m)} of ` : ''}${TYPES[type][0]}${street ? ` on ${street}` : ''}`).join(' and ')).join(', or ');
    return to ? `You can’t get to ${to} without ${needs}.` : `There’s no loop from here without ${needs}.`;
  },
};
// What each road type is called in a sentence, and on the button that allows it.
const TYPES = { some: ['streets with some traffic', 'some traffic'], lane: ['painted lane on a busy road', 'painted lanes'], busy: ['busy road with no lane', 'busy roads'],
  gravel: ['gravel', 'gravel'], rough: ['rough trail', 'rough trail'] };

/** Say why there is no ride, with a button for each change that would make one. */
function explain(answer, by) {
  const to = answer.stop === undefined ? spots.end : by[answer.stop]; // the place that can't be reached
  back(PROBLEMS[answer.problem](answer, to && (to.name === ON_MAP ? 'that spot' : to.name)));
  for (const { change, needs } of answer.ways || []) {
    $('where').append(el('button', { type: 'button', textContent: `Allow ${needs.map(({ type }) => TYPES[type][1]).join(' and ')}`,
      onclick: () => { Object.assign(choices, change); show(); save(); run(); } }));
  }
}

// The rides shown lately, so that another day brings different ones. A ride is kept as its length and a number for each stretch of it,
// not as a line or a place, and it never leaves the phone.
const MOST_SHOWN = 30, today = () => new Date().toDateString();
const readShown = () => { try { return JSON.parse(localStorage.getItem(SHOWN)) || []; } catch { return []; } };
/** Rides from today don't count, so that the same plan gives the same rides until tomorrow. */
const shownBefore = () => readShown().filter((s) => s.day !== today());
function remember(list) {
  const shown = readShown(), fresh = list.filter((r) => r.mark).map((r) => ({ day: today(), metres: Math.round(r.metres), stretches: r.mark }))
    .filter((r) => !shown.some((s) => s.metres === r.metres && s.stretches.length === r.stretches.length));
  try { localStorage.setItem(SHOWN, JSON.stringify([...shown, ...fresh].slice(-MOST_SHOWN))); } catch { /* private browsing, or no room */ }
}

let sets = [], at = 0; // every three rides shown for this plan, with what to say about them, and which are on the screen
let rides = [], chosen = 0, lit = null; // lit: the kind of road picked out on the map, or null

let busy = false, again = false; // again: the plan changed while rides were being found
async function run(others = false) {
  if (busy) { again = true; return; }
  busy = true;
  const button = $('find'), rest = [$('go'), $('show-list')];
  for (const b of [button, ...rest]) b.disabled = true;
  if (form.hidden) message('Finding rides…');
  stopSharing();
  if ($('more')) $('more').disabled = true;
  button.textContent = 'Finding rides…';
  try {
    await settling; // a place typed just before the tap
    if (!spots.start && !others) {
      const problem = await locate();
      if (problem && !here) return back(problem);
      if (!inside(here)) return back(`You’re not in ${region.name}. Type a start there or tap the map.`);
    }
    await Promise.all(stops.map((s) => s.naming));
    const start = spots.start?.at || here, end = spots.end?.at || null, by = stops;
    const long = !isDirect();
    const answer = others ? await send({ others }) : await find({ start, end, stops: by.map((s) => s.at), names: by.map((s) => (s.name === ON_MAP ? 'your spot on the map' : s.name)), back: !!end && form.elements.trip.value === 'back', bike: choices.bike, known: shownBefore(),
      [choices.unit === 'time' ? 'minutes' : 'km']: long ? span() : 0,
      prefs: Object.fromEntries(Object.keys(DEFAULTS).map((k) => [k, choices[k]])) });
    if (answer.problem) {
      if (answer.detail) console.error(answer.detail);
      return explain(answer, by);
    }
    const { rides } = answer;
    for (const r of rides) {
      Object.assign(r, { bike: choices.bike, fromStart: answer.fromStart, fromEnd: answer.fromEnd,
        stops: r.stops.map((s, k) => ({ ...s, at: by[s.i].at, number: k + 1, gap: answer.stopGaps[s.i] })) });
    }
    const missed = long && !answer.tooShort && Math.abs(rides[0].off) > 0.15;
    const words = [
      answer.round && 'Those were all the good rides for this plan. Here are the first ones again.',
      answer.tooShort && `${asked([span()[1], span()[1]])} isn’t enough. The most direct way ${end ? form.elements.trip.value === 'back' ? 'there and back' : 'there' : 'by your stops'} is about ${choices.unit === 'time' ? duration(rides[0].seconds / 60) : distance(rides[0].metres)}, so these are the direct ways.`,
      missed && `Nothing quite that long fits here. The closest is ${choices.unit === 'time' ? duration(rides[0].seconds / 60) : distance(rides[0].metres)}.`,
      answer.tooMuchGravel && 'More than a quarter of this is loose gravel. The ways with less had more busy road, or there were none.',
    ].filter(Boolean).join(' ');
    if (long && !answer.tooShort) remember(rides);
    if (!others) sets = [];
    sets.push({ rides, words, more: long && !answer.tooShort });
    form.hidden = true;
    roadTypes(false);
    $('results').hidden = $('change').hidden = false;
    $('locate').hidden = true;
    turnTo(sets.length - 1);
  } catch (error) {
    console.error(error);
    back('The road map didn’t load. Check your connection and reload the page.');
  } finally {
    for (const b of [button, ...rest]) b.disabled = false;
    busy = false;
    if ($('more')) $('more').disabled = false;
    button.textContent = findLabel();
    if (again) { again = false; if (form.hidden) run(); }
  }
}

/** Show one of the threes. */
function turnTo(i) {
  at = i;
  rides = sets[at].rides;
  message(sets[at].words);
  $('sheet').scrollTop = 0;
  lit = null;
  pick(0, true);
}

// ------------------------------------------------------------------ sharing a ride

// A ride often starts at home, so where it starts is left out of the link unless they add it. An end is too, when it is a street
// address or a spot on the map and not a place with a name. js/link.js says how.
let shared = null; // the ride a friend sent, while it is on the screen
let making = 0, outgoing = null; // outgoing: what the Share link button sends, ready before the tap because a phone only shares from one
const isPrivate = (spot) => !spot?.kind || spot.kind === 'Address';
const SECRET = 'quiet-ride-hide';
function secret() { // two numbers that never leave the phone, so that nobody can work back from the cut ends of a ride
  try {
    const kept = JSON.parse(localStorage.getItem(SECRET));
    if (kept?.length === 2) return kept;
  } catch { /* private browsing */ }
  const made = [...crypto.getRandomValues(new Uint32Array(2))].map((n) => n / 2 ** 32);
  try { localStorage.setItem(SECRET, JSON.stringify(made)); } catch { /* private browsing */ }
  return made;
}
const words = (r) => `${r.title}, ${distance(r.metres)}`;

function openSharing() {
  showOnly(null);
  $('results').hidden = $('change').hidden = true;
  $('sharing').hidden = false;
  $('sheet').scrollTop = 0;
  const { loop } = rides[chosen];
  $('no-start-what').textContent = loop ? 'Leave out where it starts and ends' : 'Leave out where it starts';
  $('no-start').checked = isPrivate(spots.start);
  $('no-end-row').hidden = loop;
  $('no-end').checked = !loop && isPrivate(spots.end);
  $('sharing-title').focus({ preventScroll: true });
  makeLink();
}

/** Make the link, and show on the map what it holds. */
async function makeLink() {
  const mine = ++making, r = rides[chosen], start = $('no-start').checked, hidden = { start, end: r.loop ? start : $('no-end').checked };
  outgoing = null;
  $('send').disabled = true;
  $('send').textContent = 'Share link';
  $('sharing-what').textContent = 'Making the link…';
  const answer = await send({ share: { key: r.key, hidden, secret: secret(), region: region.id, bike: r.bike } });
  if (mine !== making) return; // changed or closed since
  if (answer.problem) {
    if (answer.detail) console.error(answer.detail);
    $('sharing-what').textContent = answer.problem === 'too-short' ? 'This ride is too short to leave that out. Take the tick off to share all of it.' : 'This ride couldn’t be made into a link. Try another one.';
    map.draw([r], 0, true);
    return;
  }
  const { ride: sent, link } = answer;
  outgoing = { title: 'Lemon Squeezy', text: `Bike ride: ${words(sent)}`, url: new URL(place.page, document.baseURI).href + link };
  $('sharing-what').textContent = `${words(sent)}. ${hidden.start || hidden.end ? 'The map shows the part your friends will get, cut off a few blocks away.' : 'Your friends will get all of it, with the exact start and end.'}`;
  $('send').disabled = false;
  map.draw([sent], 0, true);
  map.stops(sent.stops);
}

function stopSharing() {
  making++;
  outgoing = null;
  $('sharing').hidden = true;
}

const tell = (text) => { if (shared) message(`${sets[at].words} ${text}`); else $('sharing-what').textContent = text; };
/** Hand a link to the phone's share menu, or copy it where there is none. */
async function sendLink(what, after = () => {}) {
  if (navigator.share && matchMedia('(pointer:coarse)').matches) {
    try {
      await navigator.share(what);
      return after();
    } catch (error) {
      if (error.name === 'AbortError') return; // they closed the menu
    }
  }
  try {
    await navigator.clipboard.writeText(what.url);
    tell('Link copied.');
  } catch {
    tell(`Copy this link: ${what.url}`);
  }
}

$('share').addEventListener('click', () => (shared ? sendLink({ title: 'Lemon Squeezy', text: `Bike ride: ${words(shared)}`, url: location.href }) : openSharing()));
for (const id of ['no-start', 'no-end']) $(id).addEventListener('change', makeLink);
$('sharing-stop').addEventListener('click', closeSharing);
$('send').addEventListener('click', () => sendLink(outgoing, closeSharing));
function closeSharing() {
  stopSharing();
  $('results').hidden = $('change').hidden = false;
  pick(chosen, true);
  $('share').focus({ preventScroll: true });
}

/** Show the ride in a link that a friend sent. */
async function openShared(link) {
  form.hidden = true;
  $('results').hidden = $('change').hidden = false;
  $('locate').hidden = true;
  message('Opening the ride…');
  const rest = [$('go'), $('show-list'), $('share')];
  for (const b of rest) b.disabled = true;
  try {
    const answer = await send({ open: link });
    if (answer.problem) {
      if (answer.detail) console.error(answer.detail);
      return back('The road map has changed too much since this ride was shared, so it can’t be opened.');
    }
    shared = answer.ride;
    const { hidden, changed, bike, loop } = shared, gone = [hidden.start && 'start', hidden.end && 'end'].filter(Boolean).join(' and ');
    $('change').querySelector('span').textContent = 'Plan a ride';
    map.pin('start', shared.points[0]);
    if (!loop || gone) map.pin('end', shared.points.at(-1));
    sets = [{ rides: [shared], more: false, words: [
      `Shared with you${gone ? `, without the exact ${gone}` : ''}.`,
      `Timed for ${/^E/.test(BIKES[bike]?.name) ? 'an' : 'a'} ${(BIKES[bike] || BIKES.regular).name.toLowerCase()}.`,
      changed && 'The road map has changed since, so it may differ a little.'].filter(Boolean).join(' ') }];
    turnTo(0);
  } catch (error) {
    console.error(error);
    back('The road map didn’t load. Check your connection and reload the page.');
  } finally {
    for (const b of rest) b.disabled = false;
  }
}

/** From a friend's ride to planning one's own. */
function leaveShared() {
  shared = null;
  history.replaceState(null, '', location.pathname + location.search);
  $('change').querySelector('span').textContent = 'Change';
  for (const which of ['start', 'end']) map.pin(which, null);
  whereAmI();
}
window.addEventListener('hashchange', () => { if (isLink(location.hash)) location.reload(); }); // another link, opened in the same tab

function message(words) {
  $('message').hidden = !words;
  $('message').textContent = words;
}

function back(problem = '') {
  if (shared || isLink(location.hash)) leaveShared();
  stopSharing();
  form.hidden = false;
  $('results').hidden = $('change').hidden = true;
  $('locate').hidden = false;
  say(problem, true);
  if (problem) $('sheet').scrollTop = 0;
  rides = [];
  showOnly(null);
  map.draw([], 0);
  map.stops(stops);
}

for (const [id, bike] of Object.entries(BIKES)) $('bike').append(el('option', { value: id, textContent: bike.short }));
menus = [...form.querySelectorAll('select')].map(menu);

form.addEventListener('submit', (event) => { event.preventDefault(); run(); });
$('change').addEventListener('click', () => back());
$('go').addEventListener('click', () => ride.start(rides[chosen]));
$('show-list').addEventListener('click', () => {
  const r = rides[chosen];
  list.open(r, (part) => {
    map.light(list.part(r, part));
    map.fit(list.part(r, part), 16);
  });
});

// ------------------------------------------------------------------ showing rides

// Pick out one kind of road on the map, or go back to showing them all.
function showOnly(k) {
  lit = k;
  map.showOnly(k);
  const all = $('cards').querySelector('.all');
  if (all) all.hidden = k === null;
  if ($('more')) $('more').hidden = k !== null; // they take the same corner
  for (const button of $('cards').querySelectorAll('.names span button')) button.setAttribute('aria-pressed', +button.dataset.kind === k);
}
for (const id of ['go', 'show-list']) $(id)?.addEventListener('click', () => showOnly(null)); // riding and the directions show every kind

// Every road on the map in the colour of its kind, for whichever regions are on the screen. The phone already has the roads of the
// region rides are planned in. Another region's are downloaded the first time it is looked at with the colours on.
const wait = el('li', { hidden: true });
$('colours-key').append(...KINDS.map((kind) => el('li', {}, el('i', { style: `background:${kind.color}` }), kind.name)), wait);
const painted = new Map(); // region -> 'coming' or 'done'
async function paintView() {
  if (!choices.colours) return;
  const seen = map.inView();
  await Promise.all(seen.filter((r) => !painted.has(r)).map(async (r) => {
    painted.set(r, 'coming');
    waitFor(seen);
    const files = await ask({ network: { region: r.id, graph: new URL(r.graph, document.baseURI).href } });
    if (files.streets) {
      await map.addNetwork(r, files);
      painted.set(r, 'done');
    } else {
      console.error(files.detail);
      painted.delete(r); // tried again when the map next moves
    }
  }));
  waitFor(map.inView());
}
function waitFor(seen) {
  const coming = seen.some((r) => painted.get(r) === 'coming'), missing = seen.some((r) => !painted.has(r));
  wait.hidden = !coming && !missing;
  wait.textContent = coming ? 'Loading…' : 'Didn’t load';
}
function colourRoads(on) {
  choices.colours = on;
  save();
  $('colours-on').setAttribute('aria-pressed', on);
  $('colours-key').hidden = !on;
  map.network(on);
  paintView();
}
$('colours-on').addEventListener('click', () => colourRoads(!choices.colours));

// One column for each ride, so that every line can be compared across them. Tapping a column chooses that ride,
// and tapping a kind of road shows where it is.
function pick(i, fit = false) {
  chosen = i;
  if (lit !== null && rides[i].kinds[lit] < 10) lit = null;
  const kinds = KINDS.map((kind, k) => ({ ...kind, k })).filter(({ k }) => rides.some((r) => r.kinds[k] >= 10));
  const rows = [
    ['Distance', (r) => distance(r.metres)],
    ['Climbing', (r) => `${Math.round(r.up)} m`],
    ...kinds.map(({ name, color, k }) => [name, (r) => (r.kinds[k] >= 10 ? distance(r.kinds[k]) : '–'), color, k]),
    ...[['Gravel trail', (r) => r.gravel - r.loose], ['Loose gravel', (r) => r.loose]].filter(([, m]) => rides.some((r) => m(r) >= 15))
      .map(([name, m]) => [name, (r) => (m(r) >= 15 ? distance(m(r)) : '–')]),
    ...(rides.some((r) => r.rough) ? [['Rough trail', (r) => (r.rough ? distance(r.rough) : '–')]] : []),
  ];
  const names = el('div', { className: 'names' }, sets[at].more ? el('button', { type: 'button', id: 'more', textContent: 'Show others', onclick: () => (at < sets.length - 1 ? turnTo(at + 1) : run(true)) }) : null, el('button', { type: 'button', className: 'all', hidden: true, textContent: 'Show all', onclick: () => showOnly(null) }), ...rows.map(([name, , color, k]) => {
    const row = el('span', {}, ...(color ? [el('button', { type: 'button', disabled: rides[i].kinds[k] < 10, onclick: () => showOnly(lit === k ? null : k) }, el('i', { style: `background:${color}` }), name)] : [name]));
    if (!color) row.setAttribute('aria-hidden', 'true'); // each ride says these itself
    else {
      row.firstChild.dataset.kind = k;
      row.firstChild.setAttribute('aria-label', `Show on the map: ${name}`);
    }
    return row;
  }));
  $('cards').replaceChildren(names, ...rides.map((r, k) => {
    const time = duration(r.seconds / 60), label = r.labels[0] || (k ? 'Another' : 'Best fit');
    const mix = el('div', { className: 'mix' }, ...kinds.filter((x) => r.kinds[x.k] >= 10).map((x) => el('i', { style: `flex:${r.kinds[x.k]} 1 0;background:${x.color}` })));
    const card = el('button', { type: 'button', onclick: () => { if (k === chosen) lit = null; pick(k); } }, el('b', { textContent: r.seconds >= 3600 ? time.replace(' min', '') : time }),
      el('em', { textContent: label }), mix, ...rows.map(([, value]) => el('span', { textContent: value(r) })));
    card.setAttribute('role', 'radio');
    card.setAttribute('aria-checked', k === i);
    card.setAttribute('aria-label', [time, label, ...rows.map(([name, value]) => `${name} ${value(r).replace('–', 'none')}`)].join(', '));
    return card;
  }));
  detail(rides[i]);
  map.draw(rides, i, fit);
  map.stops(rides[i].stops);
  showOnly(lit);
}

$('cards').addEventListener('keydown', (event) => {
  const move = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
  if (!move) return;
  pick((chosen + move + rides.length) % rides.length);
  $('cards').children[chosen + 1].focus(); // after the names
});

function detail(r) {
  const counted = r.road ? Math.round((100 * r.counted) / r.road) : 100, bike = BIKES[r.bike] || BIKES.regular;
  const crossings = r.notes.filter((n) => n.kind === 'crossing').length;
  $('detail').replaceChildren(...[
    ...headsUp(r).map((text) => el('p', { className: 'heed', textContent: text })),
    el('h2', { textContent: r.title }),
    el('p', { className: 'fine', textContent: counted < 100 ? `Traffic is counted on ${counted}% of these streets and estimated on the rest.` : '' }),
    el('div', { className: 'after' }, download(r),
      at ? el('button', { type: 'button', className: 'quiet', id: 'earlier', textContent: 'Back to the last three', onclick: () => turnTo(at - 1) }) : null),
    el('details', { className: 'fold' }, el('summary', { textContent: 'Hills and fine print' }), hill(r),
      el('p', { className: 'fine', textContent: [
        r.busyLane >= 30 && `${distance(r.busyLane)} of the painted lane is beside heavy traffic.`,
        crossings && `It crosses a busy road without lights ${crossings === 1 ? 'once' : `${crossings} times`}.`,
        r.walk >= 10 && `Walk the bike for ${distance(r.walk)}.`,
        r.unknownPath >= 60 && `Nobody has recorded the surface of ${distance(r.unknownPath)} of the paths, so some may be gravel.`,
        r.stops.length && 'Time spent at the stops isn’t included.',
        `The time is an estimate, for ${bike.speed} km/h on the flat, slower uphill and a little faster down.`,
      ].filter(Boolean).join(' ') })),
  ].filter(Boolean));
}

// Only what could change your mind about a ride.
const STEEP = 10; // percent
function headsUp(r) {
  const gates = r.notes.filter((n) => n.kind === 'gate').length;
  const worst = r.notes.filter((n) => n.kind === 'steep').sort((a, b) => b.grade - a.grade)[0];
  return [
    r.fromStart > 150 && `Starts about ${distance(r.fromStart)} away, at the closest street or path that fits your choices`,
    r.fromEnd > 150 && `Ends about ${distance(r.fromEnd)} from the pin, at the closest path you can ride`,
    ...r.stops.filter((s) => s.gap > 150).map((s) => `Gets within ${distance(s.gap)} of ${s.name}, at the closest path you can ride`),
    r.rough && 'Part of this is rough trail, so check that bikes are allowed',
    gates && `${gates} narrow ${gates > 1 ? 'gates' : 'gate'}${r.bike.includes('trailer') ? ', maybe tight with a trailer' : ''}`,
    worst?.grade >= STEEP && `Steepest climb is ${Math.round(worst.grade)}%${worst.street ? `, on ${worst.street}` : ''}`,
  ].filter(Boolean);
}

function hill(r) {
  const w = 360, h = 54, heights = r.profile.map(([, y]) => y), low = Math.min(...heights), high = Math.max(low + 30, ...heights);
  const points = r.profile.map(([x, y]) => `${((x / r.metres) * w).toFixed(1)},${(h - 4 - ((y - low) / (high - low)) * (h - 8)).toFixed(1)}`);
  const box = el('div');
  box.innerHTML = `<svg class="hill" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="Height along the ride"><path d="M0,${h}L${points.join('L')}L${w},${h}Z" class="under"/><path d="M${points.join('L')}" class="line" fill="none" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`;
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

/** Show one of the screens that cover the whole app. Done when it closes. */
function front(box) {
  box.showModal();
  box.focus(); // not the button, which would light up its outline
  box.scrollTop = 0;
  return new Promise((done) => box.addEventListener('close', done, { once: true }));
}

// Each area on the first screen is a link to its page, so all that is left to do is remember the choice.
for (const link of document.querySelectorAll('.areas a')) {
  link.addEventListener('click', (event) => {
    Object.assign(choices, { met: true, page: link.dataset.page }); // the front page opens Toronto's or Ottawa's next time, if that is where they ride
    save();
    if (link.dataset.region !== AREA) return;
    event.preventDefault(); // it is this page
    $('welcome').close();
    picked = true;
    if (region.id === AREA) return;
    if (form.hidden) back();
    useRegion(regions.find((r) => r.id === AREA));
    map.go(region.center, 11.6);
  });
}
$('welcome-stop').addEventListener('click', () => $('welcome').close());
$('elsewhere').addEventListener('click', () => {
  $('intro').close();
  $('welcome-stop').hidden = false;
  document.querySelector('#welcome .fine').hidden = true; // it has asked by now
  for (const link of document.querySelectorAll('.areas a')) link.dataset.region === region.id ? link.setAttribute('aria-current', 'true') : link.removeAttribute('aria-current');
  front($('welcome'));
});
$('intro').querySelector('.words').append(document.querySelector('.credits').cloneNode(true));
$('intro-done').addEventListener('click', () => $('intro').close());
for (const button of document.querySelectorAll('.about')) button.addEventListener('click', () => front($('intro')));

(async () => {
  // Someone new is asked where to ride, unless a link brought them to one area's page.
  const link = readLink(location.hash);
  const asked = AREA || choices.met || underWay() || isLink(location.hash) ? null : front($('welcome')).then(() => { choices.met = true; save(); });
  regions = await json(place.regions);
  // On the front page the last region used is the best guess until the phone says where it is.
  const sent = link && regions.find((r) => r.id === link.region);
  region = sent || regions.find((r) => r.id === (AREA || lastRegion())) || regions[0];
  const broken = isLink(location.hash) && !sent;
  if (AREA) try { localStorage.setItem(LAST, AREA); } catch { /* private browsing */ }
  map = await createMap(regions, region, {
    onPick: (which, at) => {
      if (form.hidden && (which !== 'via' || stops.length >= MOST_STOPS || regionAt(at) !== region)) back();
      setSpot(which, { at, name: ON_MAP });
      if (form.hidden) run(); // a stop added to the rides on screen
    },
    canStop: () => !shared && !!(spots.start || spots.end || form.hidden) && stops.length < MOST_STOPS, // a stop is on the way between places, so those come first
    onRemove: (i) => {
      const gone = (form.hidden ? rides[chosen].stops : stops)[i].at;
      setStops(stops.filter((s) => s.at !== gone));
      if (form.hidden) run();
    },
    canRemove: () => !shared && $('sharing').hidden,
    onChoose: (i) => pick(i),
    look: look(),
  });
  map.loaded.then(() => { $('hello').className = 'done'; });
  $('hello').addEventListener('animationend', (event) => { if (event.animationName === 'leave') $('hello').hidden = true; }); // or its wheels would turn for ever, unseen
  list = directionsList({ distance });
  ride = rideScreen({ map, list, distance, duration,
    voice: { get: () => choices.voice, set: (on) => { choices.voice = on; save(); } },
    north: { get: () => !!choices.north, set: (on) => { choices.north = on; save(); } },
    onEnd: () => { if (rides.length) return pick(chosen, true); map.draw([], 0); map.stops(stops); } });
  const unfinished = ride.unfinished();
  if (unfinished) {
    $('resume').hidden = false;
    $('carry-on').onclick = () => { $('resume').hidden = true; unfinished.carryOn(); };
    $('drop').onclick = () => { $('resume').hidden = true; unfinished.forget(); };
  }
  show();
  await asked; // before the roads download, so that only the right ones do
  load();
  map.onMoved(paintView);
  if (choices.colours) colourRoads(true);
  if (sent) return openShared(link); // where they are can wait until they ride it or plan one
  if (broken) history.replaceState(null, '', location.pathname + location.search);
  await whereAmI();
  if (broken) say('That link is cut short or broken, so the ride in it can’t be opened. Ask for it again.', true);
})().catch((error) => { console.error(error); $('hello').className = 'done'; say('The map didn’t load. Check your connection and reload the page.'); });

/** Start from where the phone is, if it says. */
async function whereAmI() {
  // Without a location, the From box asks for a start. No need to say more until they look for a ride.
  const problem = await locate();
  if (here && inside(here) && !spots.start && $('ride').hidden) map.go(here, 13);
  else if (!spots.start) $('start').placeholder = 'Type a start or tap the map';
  if (problem.startsWith(OUTSIDE) && !picked) say(problem);
}
