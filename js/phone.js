// What a ride needs from the phone: where it is, a voice, and a screen that stays on. Nothing else in the app
// touches these for a ride, so an installed app can swap this file for one that also works with the phone locked.

/**
 * What to do about a refused location. A browser gives the same error when the site isn't allowed and when the whole
 * browser is turned off in the device's settings, even with the site allowed, so name both unless the site is known to be allowed.
 */
export async function howToAllow() {
  const mac = /Macintosh/.test(navigator.userAgent) && !(navigator.maxTouchPoints > 1); // an iPad calls itself a Mac
  const settings = mac ? 'System Settings > Privacy & Security > Location Services' : 'the device’s settings';
  const wholeBrowser = (await permission())?.state === 'granted';
  return wholeBrowser ? `Turn on location for this browser in ${settings}` : `Allow location for this site in the browser, and for the browser in ${settings}`;
}
const permission = async () => { try { return await navigator.permissions.query({ name: 'geolocation' }); } catch { return null; } };

/**
 * Calls onFix({ at, accuracy, heading, speed }) as the phone moves, or onProblem('denied' | 'lost', what to do).
 * After a refusal it tries again once location is allowed. Returns a stop function.
 */
export function watchPlace(onFix, onProblem) {
  if (!navigator.geolocation) { onProblem('denied', 'This browser can’t share your location'); return () => {}; }
  let id, asked, refused = false, over = false;
  const start = () => {
    if (over) return;
    navigator.geolocation.clearWatch(id);
    refused = false;
    const turn = asked = {}; // an answer about an earlier try mustn't cover a later one
    id = navigator.geolocation.watchPosition(({ coords: c }) => {
      onFix({ at: [c.longitude, c.latitude], accuracy: c.accuracy, heading: c.heading, speed: c.speed || 0 });
    }, async (error) => {
      if (error.code !== 1) return onProblem('lost');
      refused = true;
      const help = await howToAllow();
      if (!over && refused && asked === turn) onProblem('denied', help);
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
  };
  const again = () => { if (document.visibilityState === 'visible') start(); }; // the browser stops it while hidden
  // Back from the settings. Not while the browser would ask: closing its question would bring it straight back.
  const back = async () => { if (refused && (await permission())?.state !== 'prompt' && refused) start(); };
  let allowed = null;
  const changed = () => { if (refused && allowed.state === 'granted') start(); };
  permission().then((p) => { if (p && !over) { allowed = p; p.addEventListener('change', changed); } });
  start();
  document.addEventListener('visibilitychange', again);
  window.addEventListener('focus', back);
  return () => {
    over = true;
    document.removeEventListener('visibilitychange', again);
    window.removeEventListener('focus', back);
    allowed?.removeEventListener('change', changed);
    navigator.geolocation.clearWatch(id);
  };
}

/**
 * Calls onTurn(degrees from north) as the phone is turned. An iPhone asks the rider first, and only from a tap.
 * Without a compass, or without a yes, it never calls. Returns a stop function.
 */
export function watchCompass(onTurn) {
  const kind = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation';
  let over = false;
  const turned = (e) => {
    const north = Number.isFinite(e.webkitCompassHeading) ? e.webkitCompassHeading : e.absolute && Number.isFinite(e.alpha) ? 360 - e.alpha : null;
    if (north !== null) onTurn((north + (screen.orientation?.angle || 0)) % 360);
  };
  const start = () => { if (!over) window.addEventListener(kind, turned); };
  const ask = window.DeviceOrientationEvent?.requestPermission;
  if (ask) ask.call(DeviceOrientationEvent).then((answer) => { if (answer === 'granted') start(); }).catch(() => {});
  else start();
  return () => { over = true; window.removeEventListener(kind, turned); };
}

/** Says something out loud. iPhones allow it only after a first call made from a tap. */
export function speak(words) {
  if (!window.speechSynthesis) return;
  speechSynthesis.cancel();
  speechSynthesis.speak(Object.assign(new SpeechSynthesisUtterance(words), { lang: 'en-CA' }));
}
export const hush = () => window.speechSynthesis?.cancel();

/** Keeps the screen on. Calls onChange(true or false) as that starts or fails. Returns a stop function. */
export function stayAwake(onChange) {
  let lock = null, over = false;
  const hold = async () => {
    if (over || document.visibilityState !== 'visible') return;
    try {
      const got = await navigator.wakeLock.request('screen');
      if (over) return void got.release();
      lock = got;
      onChange(true);
    } catch { if (!over) onChange(false); }
  };
  hold();
  document.addEventListener('visibilitychange', hold); // the lock is dropped whenever the page is hidden
  return () => { over = true; document.removeEventListener('visibilitychange', hold); lock?.release(); };
}
