// The screen for riding: the map follows the rider, with the next turn on top.
import { follow, facing, say, swing, roadNear, slice } from './turns.js';
import { arrow, picture, FLAG } from './directions.js';
import { KINDS } from './map.js';
import { place } from './place.js';
import { watchPlace, watchCompass, speak, hush, stayAwake } from './phone.js';

const SAVED = `quiet-ride-under-way${place.keys}`, FORGET = 12 * 3600e3;
const EARLY = 150, NOW = 40; // metres before a turn to announce it, and to say it again
const TOGETHER = 60;         // turns closer than this are given as one: "left, then right"
const POOR = 100;            // metres of GPS error that are too many to follow a street

/** Is there a ride that was cut short? */
export const underWay = () => { try { return !!localStorage.getItem(SAVED); } catch { return false; } };

const $ = (id) => document.getElementById(id);
const lower = (s) => s[0].toLowerCase() + s.slice(1);
const aloud = (step) => say({ ...step, street: step.street.split(' - ')[0] }); // some streets have a second name in another script

const pointer = (turn) => `<path transform="rotate(${Math.round(turn)} 12 12)" d="M12 21V3M6 9l6-6 6 6"/>`;
const DOTS = '<path d="M5 12h.01M12 12h.01M19 12h.01"/>';

/**
 * map: from createMap. list: from directionsList. distance, duration: put metres and minutes in words.
 * voice.get, voice.set: whether to speak. north.get, north.set: whether north is up, or else the way the rider is going. onEnd: called when the rider stops.
 */
export function rideScreen({ map, list, distance, duration, voice, north, onEnd }) {
  let ride = null, track, now, fix, stops = [], said, following, sure, face, heading, compass, about = null;

  const show = (icon, big, small, tone = '') => {
    $('turn').className = tone;
    $('turn-icon').innerHTML = icon;
    $('turn-far').textContent = big;
    $('turn-what').textContent = small;
  };
  const tell = (key, words) => {
    if (said.has(key)) return;
    said.add(key);
    if (voice.get()) speak(words);
  };
  const save = () => {
    if (!ride) return;
    try { localStorage.setItem(SAVED, JSON.stringify({ ride, along: now?.along || 0, at: Date.now() })); } catch { /* no room, or private browsing */ }
  };
  const forget = () => { try { localStorage.removeItem(SAVED); } catch { /* private browsing */ } };

  /** Pick out a stretch of the ride and say what kind of road it is, or stop with null. */
  function describe(found) {
    about = found?.road || null;
    $('about').hidden = !about;
    map.light(about && slice(ride.points, about.from, about.to));
    if (!about) return;
    const { level, street, surface, heavy, vehicles, year } = about, name = KINDS[level].name;
    $('about-dot').style.background = KINDS[level].color;
    $('about-kind').textContent = [name, surface].filter(Boolean).join(', ');
    $('about-more').textContent = [
      `${street ? `${street}, ` : ''}${distance(found.metres).replace(' ', '\u00a0')}`,
      level === 0 ? '' : vehicles ? `about ${(Math.round(vehicles / 100) * 100 || vehicles).toLocaleString('en-CA')} vehicles a day, counted ${year}`
        : heavy ? 'beside heavy traffic, estimated' : 'traffic is estimated',
    ].filter(Boolean).join('. ').replace(/\. (.)/, (_, c) => `. ${c.toUpperCase()}`);
  }
  const tap = (spot, reach) => {
    const found = ride?.roads?.length ? roadNear(ride, spot, now?.along) : null;
    describe(found && found.distance <= reach && found.road !== about ? found : null);
  };

  function centre(on) {
    following = on;
    $('centre').hidden = on;
    if (!on) return;
    if (!about) map.light(null); // a part picked from the directions
    place();
  }

  /** Put the rider on the map, and the map around them unless they have moved it. Returns the direction at the top. */
  function place(duration) {
    if (!fix) return 0;
    heading = face(fix, now, compass);
    const up = north.get() ? 0 : heading ?? map.bearing();
    map.rider(fix.at, heading, following ? up : null, { north: north.get(), duration });
    map.wayBack(now.on ? null : [fix.at, now.spot]);
    return following ? up : map.bearing();
  }

  function turned(degrees) {
    compass = degrees;
    if (fix && face(fix, now, compass) !== heading) place(250);
  }

  function update(next) {
    if (next.accuracy > POOR) {
      return show(DOTS, 'Finding you…', next.accuracy > 1000 ? 'Turn on Precise Location for this browser in the phone’s settings' : 'The GPS signal is weak here');
    }
    fix = next;
    now = track.update(fix);
    const up = place();
    list.follow(now.next ? now.next.index : null);
    if (about && now.at(about.to) < now.along) describe(null); // it's behind us
    $('left').textContent = distance(now.left);
    $('left-time').textContent = duration(Math.max(1, (ride.seconds * now.left) / track.total / 60));
    if (now.done) {
      show(FLAG, 'You’re there', ride.title);
      tell('done', 'You’ve arrived.');
      $('left').textContent = '0 m';
      $('left-time').textContent = '0 min';
      return finish();
    }
    if (!now.on) {
      const { spot } = now, east = (spot[0] - fix.at[0]) * Math.cos((spot[1] * Math.PI) / 180);
      const way = (Math.atan2(east, spot[1] - fix.at[1]) * 180) / Math.PI;
      if (now.started) tell('off', 'You’re off the route.');
      return show(pointer(swing(up, way)), distance(now.distance), now.started ? 'Off the route. It’s this way' : 'To the start of the route', 'off');
    }
    said.delete('off');
    if (now.backwards) {
      tell('back', 'You’re going the wrong way along the route.');
      return show(arrow(180), 'Turn around', 'The route goes the other way', 'off');
    }
    said.delete('back');
    const { next: step, then } = now;
    if (!step) return show(FLAG, distance(now.left), 'To the end');
    const after = then && then.away - step.away < TOGETHER ? `, then ${lower(say({ ...then, street: '', path: false }))}` : '';
    show(picture(step), distance(step.away), say(step) + after);
    if (step.away <= NOW) tell(`${step.index} now`, aloud(step) + after);
    else if (step.away <= EARLY && step.away > NOW + 25) tell(`${step.index} early`, `In ${Math.round(step.away / 10) * 10} metres, ${lower(aloud(step))}`);
  }

  const problem = (kind) => show(DOTS, kind === 'denied' ? 'No location' : 'Finding you…',
    kind === 'denied' ? 'Allow location for this site in the browser, then start again' : 'Waiting for a GPS signal');

  // Stop using the phone, but leave the screen up so the rider can see they arrived.
  function finish() {
    stops.forEach((stop) => stop());
    stops = [];
    forget();
    $('screen-off').hidden = true;
    $('end-ride').textContent = 'Done';
    ride = null;
  }

  function begin(chosen, along = 0) { // has to run from a tap, or an iPhone stays silent
    ride = chosen;
    track = follow(ride, along);
    now = fix = heading = compass = null;
    face = facing();
    said = new Set();
    sure = 0;
    document.body.classList.add('riding');
    $('ride').hidden = false;
    $('end-ride').textContent = 'End';
    $('left').textContent = distance(ride.metres);
    $('left-time').textContent = duration(ride.seconds / 60);
    show(DOTS, 'Finding you…', ride.title);
    if (voice.get()) speak('Starting your ride.');
    map.draw([ride], 0);
    map.stops(ride.stops || []);
    map.riding(() => centre(false), tap);
    describe(null);
    centre(true);
    stops = [watchPlace(update, problem), watchCompass(turned), stayAwake((awake) => { $('screen-off').hidden = awake; })];
    save();
  }

  function end() {
    finish();
    hush();
    document.body.classList.remove('riding');
    list.close();
    $('about').hidden = true;
    about = null;
    $('ride').hidden = true;
    map.riding(null);
    onEnd();
  }

  $('centre').addEventListener('click', () => centre(true));
  $('about-close').addEventListener('click', () => describe(null));
  $('list').addEventListener('click', () => {
    if (!ride) return;
    list.open(ride, (part) => {
      centre(false);
      map.fit(slice(ride.points, part.from, part.to), 17);
      map.light(slice(ride.points, part.from, part.to));
    }, now ? now.next?.index ?? null : undefined);
  });
  const pointed = () => { $('up-what').textContent = north.get() ? 'North up' : 'Travel up'; };
  $('up').addEventListener('click', () => {
    north.set(!north.get());
    pointed();
    centre(true);
  });
  pointed();
  map.onTurn((bearing) => { $('needle').setAttribute('transform', `rotate(${(-bearing).toFixed(1)} 12 12)`); });
  // The map credit and the directions fit between the turn and the bar, whatever their heights.
  const sizes = new ResizeObserver(() => { for (const id of ['turn', 'ride-bar']) document.body.style.setProperty(`--${id}`, `${$(id).offsetHeight}px`); });
  sizes.observe($('turn'));
  sizes.observe($('ride-bar'));
  $('end-ride').addEventListener('click', () => {
    if (!ride || Date.now() - sure < 4000) return end();
    sure = Date.now(); // a bump on the handlebars shouldn't end a ride
    $('end-ride').textContent = 'End it?';
    setTimeout(() => { if (ride) $('end-ride').textContent = 'End'; }, 4000);
  });
  const muted = () => { $('voice').setAttribute('aria-pressed', voice.get()); };
  $('voice').addEventListener('click', () => {
    voice.set(!voice.get());
    muted();
    if (voice.get()) speak('Voice on.');
    else hush();
  });
  muted();
  document.addEventListener('visibilitychange', save);

  return {
    /** ride: { points, pieces, steps, stops, roads, notes, metres, seconds, title } */
    start({ points, pieces, steps, stops, roads, notes, metres, seconds, title }) {
      begin({ points, pieces, steps, stops, roads, metres, seconds, title, notes: notes.filter((n) => ['gravel', 'rough', 'unknown'].includes(n.kind)).map(({ kind, points: p }) => ({ kind, points: p })) });
    },
    /** A ride cut short by the browser closing the page: { carryOn, forget }, or null. */
    unfinished() {
      try {
        const saved = JSON.parse(localStorage.getItem(SAVED));
        if (saved && Date.now() - saved.at < FORGET) return { carryOn: () => begin(saved.ride, saved.along), forget };
      } catch { /* nothing usable */ }
      forget();
      return null;
    },
  };
}
