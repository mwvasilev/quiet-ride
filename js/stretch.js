// A slider with one handle that stretches: the knob sets a value, and the small grip beside it pulls a range out of it.
// Pushing the grip back home makes it one value again.
const PAD = 16, HOME = 25; // where the ends of the bar are, and how far the grip sits from the knob, in pixels. css/app.css has them too

/** Makes a slider in `box`. onChange gets [from, to], which are the same unless it is a range. Returns set(values, [from, to], words). */
export function stretchy(box, onChange) {
  let values = [0, 1], from = 0, to = 0, held = null, words = String;
  const part = (name, label) => {
    const i = document.createElement('i');
    i.className = name;
    if (label) Object.assign(i, { role: 'slider', tabIndex: 0, ariaLabel: label });
    box.append(i);
    return i;
  };
  part('band');
  const grip = part('grip', 'Up to'), knob = part('knob', 'How long');
  const last = () => values.length - 1;
  const step = () => (box.clientWidth - 2 * PAD - HOME + 5) / last(); // pixels between two values
  const within = (i, low = 0, high = last()) => Math.min(high, Math.max(low, Math.round(i)));

  function draw() {
    box.style.setProperty('--from', from / last());
    box.style.setProperty('--to', to / last());
    for (const [i, at] of [[knob, from], [grip, to]]) {
      Object.assign(i, { ariaValueMin: values[0], ariaValueMax: values[last()], ariaValueNow: values[at], ariaValueText: words(values[at]) });
    }
  }
  function move(newFrom, newTo) {
    if (newFrom === from && newTo === to) return;
    [from, to] = [newFrom, newTo];
    draw();
    onChange([values[from], values[to]]);
  }
  /** Move the knob, and the grip with it. */
  const carry = (i) => { const wide = to - from, at = within(i, 0, last() - wide); move(at, at + wide); };
  const pull = (i) => move(from, within(i, from));

  const place = (event) => event.clientX - box.getBoundingClientRect().left;
  box.addEventListener('pointerdown', (event) => {
    const x = place(event), knobAt = PAD + from * step(), gripAt = PAD + HOME + to * step(), onGrip = x > (knobAt + gripAt) / 2 + 1;
    if (onGrip ? x > gripAt + 26 : x < knobAt - 26) carry((x - PAD) / step()); // a tap on the bar brings the knob there
    held = { x, from, to, onGrip: onGrip && x <= gripAt + 26 };
    box.setPointerCapture(event.pointerId);
  });
  box.addEventListener('pointermove', (event) => {
    if (!held) return;
    const by = (place(event) - held.x) / step();
    if (held.onGrip) pull(held.to + by);
    else carry(held.from + by);
  });
  for (const type of ['pointerup', 'pointercancel']) box.addEventListener(type, () => { held = null; });
  box.addEventListener('keydown', (event) => {
    const by = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key];
    if (!by) return;
    event.preventDefault();
    if (event.target === grip) pull(to + by);
    else carry(from + by);
  });
  const closest = (v) => values.reduce((best, x, i) => (Math.abs(x - v) < Math.abs(values[best] - v) ? i : best), 0);
  return (list, pair, say) => {
    [values, words] = [list, say];
    [from, to] = pair.map(closest);
    draw();
  };
}
