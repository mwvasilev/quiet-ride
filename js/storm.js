// The thunder and lightning that go with a switch to metal mode. Both are made here, so there is nothing to download.

const SECONDS = 4.5;

/** One clap of thunder, as sound samples: a crack that tears, then a rumble that rolls away. */
export function thunder(rate) {
  const out = new Float32Array(Math.round(rate * SECONDS));
  const rolls = [[0.04, 1, 0.5], [0.55, 0.6, 0.45], [0.95, 0.85, 0.6], [1.8, 0.5, 0.7], [2.6, 0.3, 0.8]]; // when, how loud, how long
  let deep = 0, low = 0, last = 0, tear = 1;
  for (let i = 0; i < out.length; i++) {
    const t = i / rate, noise = Math.random() * 2 - 1;
    // The rumble gets duller as it rolls away. It keeps some middle in it, because a phone can't play deep notes.
    const cut = 1 - Math.exp(-2 * Math.PI * (110 + 900 * Math.exp(-t * 1.6)) / rate);
    deep += (noise - deep) * cut;
    low += (deep - low) * cut;
    let loud = 0;
    for (const [at, peak, length] of rolls) if (t > at) loud += peak * Math.min(1, (t - at) / 0.05) * Math.exp(-(t - at) / length);
    if (i % Math.round(rate * 0.012) === 0) tear = 0.25 + 0.75 * Math.random();
    const crack = (noise - last) * tear * Math.min(1, t / 0.002) * Math.exp(-t / 0.11);
    last = noise;
    out[i] = Math.tanh(low * loud * 9 + crack * 0.8) * Math.min(1, (SECONDS - t) / 0.6);
  }
  const top = out.reduce((most, x) => Math.max(most, Math.abs(x)), 0);
  return out.map((x) => x * 0.85 / top);
}

let sound = null;
export function hushStorm() {
  sound?.close().catch(() => {});
  sound = null;
}

/** Plays the thunder. Browsers allow it only from a tap. */
function clap() {
  hushStorm();
  const Sound = window.AudioContext || window.webkitAudioContext;
  if (!Sound) return;
  if (navigator.audioSession) navigator.audioSession.type = 'ambient'; // on an iPhone: quiet when it's on silent, and music plays on
  const mine = sound = new Sound();
  const samples = thunder(mine.sampleRate);
  const buffer = mine.createBuffer(1, samples.length, mine.sampleRate);
  buffer.getChannelData(0).set(samples);
  const source = mine.createBufferSource();
  source.buffer = buffer;
  source.connect(mine.destination);
  source.onended = () => {
    if (sound === mine) hushStorm();
    if (navigator.audioSession) navigator.audioSession.type = 'auto'; // the voice on a ride has to be heard
  };
  mine.resume().catch(() => {});
  source.start();
}

/** A jagged line from one point to another, as an SVG path. Adds side branches to `more`. */
function bolt([x, y], [toX, toY], more) {
  const steps = Math.max(4, Math.round(Math.hypot(toX - x, toY - y) / 26)), sway = Math.hypot(toX - x, toY - y) * 0.055;
  let path = `M${x.toFixed()} ${y.toFixed()}`;
  for (let i = 1; i <= steps; i++) {
    const off = i < steps ? (Math.random() * 2 - 1) * sway : 0;
    const at = [x + (toX - x) * i / steps + off, y + (toY - y) * i / steps + off * 0.3];
    path += `L${at[0].toFixed()} ${at[1].toFixed()}`;
    if (more && i > 1 && i < steps - 1 && Math.random() < 0.38) {
      const side = Math.random() < 0.5 ? -1 : 1, reach = (toY - y) * (0.12 + Math.random() * 0.16);
      more.push(bolt(at, [at[0] + side * reach * 0.8, at[1] + reach]));
    }
  }
  return path;
}

/**
 * Two strikes of lightning behind what is in `box`, with thunder. Only two, almost a second apart, each fading
 * slowly: fast flashing can set off a seizure. css/app.css holds the timing, and the still version for reduced motion.
 */
export function storm(box) {
  const wide = box.clientWidth, high = box.clientHeight;
  const strikes = [[0.24, 0.12, 0.7], [0.72, 0.9, 0.8]].map(([from, to, down]) => {
    const branches = [], trunk = bolt([wide * from, -10], [wide * to, high * down], branches);
    return `<g class="strike"><path d="${trunk}"/><path class="branch" d="${branches.join('')}"/></g>`;
  });
  box.querySelector('.storm')?.remove();
  box.insertAdjacentHTML('afterbegin', `<div class="storm"><i></i><i></i><svg viewBox="0 0 ${wide} ${high}">${strikes.join('')}</svg></div>`);
  clap();
}
