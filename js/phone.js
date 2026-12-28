// What a ride needs from the phone: where it is, a voice, and a screen that stays on. Nothing else in the app
// touches these for a ride, so an installed app can swap this file for one that also works with the phone locked.

/** Calls onFix({ at, accuracy, heading, speed }) as the phone moves, or onProblem('denied' | 'lost'). Returns a stop function. */
export function watchPlace(onFix, onProblem) {
  if (!navigator.geolocation) { onProblem('denied'); return () => {}; }
  let id;
  const start = () => {
    navigator.geolocation.clearWatch(id);
    id = navigator.geolocation.watchPosition(({ coords: c }) => onFix({ at: [c.longitude, c.latitude], accuracy: c.accuracy, heading: c.heading, speed: c.speed || 0 }),
      (error) => onProblem(error.code === 1 ? 'denied' : 'lost'), { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
  };
  const again = () => { if (document.visibilityState === 'visible') start(); }; // the browser stops it while hidden
  start();
  document.addEventListener('visibilitychange', again);
  return () => { document.removeEventListener('visibilitychange', again); navigator.geolocation.clearWatch(id); };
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
