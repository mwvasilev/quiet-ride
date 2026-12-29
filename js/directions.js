// The directions as a list: every turn, how far to the next one, and what kinds of road are on the way.
import { say, measure, slice } from './turns.js';
import { KINDS } from './map.js';

const $ = (id) => document.getElementById(id);
const el = (tag, className = '', text = '') => Object.assign(document.createElement(tag), { className, textContent: text });

/** An arrow that comes up from the bottom and leaves at an angle. */
export function arrow(turn) {
  if (Math.abs(turn) > 165) return '<path d="M16 21V9a4 4 0 0 0-8 0v8M4 13l4 4 4-4"/>';
  const a = (turn * Math.PI) / 180, sharp = Math.abs(turn) > 105;
  const from = 12 - (sharp ? 7.5 : 5) * Math.sin(a), bend = sharp ? 6 : 12; // leave room on the side it turns to
  const x = from + (sharp ? 14 : 10) * Math.sin(a), y = bend - 9 * Math.cos(a);
  const barb = (side) => `${(x - 5 * Math.sin(a + side)).toFixed(1)} ${(y + 5 * Math.cos(a + side)).toFixed(1)}`;
  return `<path d="M${from.toFixed(1)} 21V${bend}L${x.toFixed(1)} ${y.toFixed(1)}M${barb(0.7)}L${x.toFixed(1)} ${y.toFixed(1)}L${barb(-0.7)}"/>`;
}
const PIN = '<path d="M12 21.5c4.4-5 6.5-8.7 6.5-12a6.5 6.5 0 0 0-13 0c0 3.3 2.1 7 6.5 12zM12 9.5h.01"/>';
/** The picture for a step: a turn, or a pin for a stop on the way. */
export const picture = ({ turn, stop }) => (stop ? PIN : arrow(turn));
export const FLAG = '<path d="M6 21V4h11l-3 4 3 4H6"/>';

/** The ride cut at its turns: { from, to, words, icon, metres, kinds }, with from and to places in points and kinds in metres. */
export function legs({ points, steps, roads = [] }) {
  const at = measure(points), last = points.length - 1, first = roads.find((r) => r.street);
  const cuts = [{ index: 0, icon: arrow(0), words: first && at[first.from] < 100 ? `Start on ${first.street}` : 'Start' },
    ...steps.map((s) => ({ index: s.index, icon: picture(s), words: say(s) }))];
  return cuts.map(({ index: from, icon, words }, i) => {
    const to = cuts[i + 1]?.index ?? last, kinds = KINDS.map(() => 0);
    for (const r of roads) kinds[r.level] += Math.max(0, at[Math.min(to, r.to)] - at[Math.max(from, r.from)]);
    return { from, to, icon, words, metres: at[to] - at[from], kinds };
  });
}

/**
 * The list on screen. open(ride, onPick) shows it, and calls onPick(points of the part) for a tapped row.
 * follow(index) marks where the rider is, as the place in points of their next turn, or null at the last part.
 */
export function directionsList({ distance }) {
  const box = $('directions'), rows = $('directions-rows');
  let parts = [];
  const close = () => { box.hidden = true; };
  $('directions-close').addEventListener('click', close);
  box.addEventListener('keydown', (event) => { if (event.key === 'Escape') close(); });

  function kindsOf(part) {
    const line = el('span', 'kinds');
    // A few metres of another kind at a corner would only be noise, but a busy road is always listed.
    const shown = part.kinds.map((m, k) => ({ m, ...KINDS[k], busy: k === KINDS.length - 1 }))
      .filter(({ m, busy }) => m >= (busy ? 10 : Math.min(30, part.metres / 2)));
    for (const { m, name, color } of shown) {
      const one = el('span', '', shown.length > 1 ? `${name} ${distance(m)}` : name), dot = el('i');
      dot.style.background = color;
      one.prepend(dot);
      line.append(one);
    }
    return line;
  }

  function row(part, onPick) {
    const button = el('button'), what = el('span', 'what', part.words), li = el('li');
    button.type = 'button';
    button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${part.icon}</svg>`;
    what.append(kindsOf(part));
    button.append(what, el('span', 'far', distance(part.metres)));
    button.addEventListener('click', () => { close(); onPick(part); });
    li.append(button);
    return li;
  }

  function follow(index) {
    const next = index === null ? parts.length : parts.findIndex((p) => p.from === index);
    [...rows.children].forEach((li, i) => {
      li.classList.toggle('done', i < next - 1);
      if (i === next) li.setAttribute('aria-current', 'step');
      else li.removeAttribute('aria-current');
    });
    return rows.children[next];
  }

  return {
    close,
    follow,
    open(ride, onPick, index) {
      parts = legs(ride);
      const end = el('li', 'end', 'The end');
      end.insertAdjacentHTML('afterbegin', `<svg viewBox="0 0 24 24" aria-hidden="true">${FLAG}</svg>`);
      rows.replaceChildren(...parts.map((part) => row(part, onPick)), end);
      box.hidden = false;
      rows.scrollTop = 0;
      if (index !== undefined) follow(index)?.scrollIntoView({ block: 'center' });
      $('directions-close').focus({ preventScroll: true });
    },
    part: ({ points }, { from, to }) => slice(points, from, to),
  };
}
