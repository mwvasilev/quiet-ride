import * as maplibregl from '../vendor/maplibre/maplibre-gl.mjs';

// The map tells three things apart. The finer kinds (path or street, bike lane or none) are listed with the ride.
export const LEVELS = [
  { name: 'calm', color: '#12805f' },
  { name: 'some traffic', color: '#f2b01e' },
  { name: 'busy', color: '#d6452b' },
];
export const levelOf = (look) => Math.max(0, Math.min(2, look - 1));
const RIDE_ZOOM = 16.4; // about 400 m of road ahead on a phone
const FONT = ['Figtree', 'sans-serif'];
const text = (color, halo = '#fffffa') => ({ 'text-color': color, 'text-halo-color': halo, 'text-halo-width': 1.6 });
const wide = (...stops) => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops];
const empty = { type: 'FeatureCollection', features: [] };

function style(region) {
  const roads = (id, filter, color, width, more = {}) => ({ id, type: 'line', source: 'base', 'source-layer': 'roads', filter,
    layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': width, ...more } });
  const labels = (id, filter, size, color, more = {}) => ({ id, type: 'symbol', source: 'base', 'source-layer': 'labels', filter,
    layout: { 'text-field': ['get', 'n'], 'text-font': FONT, 'text-size': size, 'text-max-width': 7, 'symbol-sort-key': ['get', 'w'], ...more }, paint: text(color) });
  const green = (k, color) => ({ id: `green-${k}`, type: 'fill', source: 'base', 'source-layer': 'green', filter: ['==', 'k', k], paint: { 'fill-color': color, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 10, 0.5, 13, 1] } });
  return {
    version: 8,
    sources: {
      base: { type: 'vector', url: `pmtiles://${new URL(region.map, document.baseURI)}`, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' },
      others: { type: 'geojson', data: empty },
      back: { type: 'geojson', data: empty },
      ride: { type: 'geojson', data: empty },
    },
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': '#f1f1ea' } },
      green('farm', '#eaedd6'), green('wood', '#d3e4c6'), green('green', '#d9eacb'), green('beach', '#f3e7bf'),
      { id: 'water', type: 'fill', source: 'base', 'source-layer': 'water', paint: { 'fill-color': '#b5dbe9' } },
      roads('service', ['==', 'r', 1], '#fff', wide(14, 1, 18, 6)),
      roads('edge', ['>=', 'r', 2], '#d8d8cd', wide(11, 0.8, 14, 4.2, 18, 20)),
      roads('local', ['==', 'r', 2], '#fff', wide(12, 0.6, 14, 2.8, 18, 17)),
      roads('collector', ['==', 'r', 3], '#fff', wide(11, 1, 14, 4, 18, 20)),
      roads('main', ['>=', 'r', 4], ['interpolate', ['linear'], ['zoom'], 11, '#fff', 14, '#f8e9c3'], wide(8, 0.6, 11, 1.6, 14, 5, 18, 24)),
      roads('paths', ['==', 'r', 0], '#74ab8c', wide(12, 0.8, 14, 1.5, 18, 4), { 'line-dasharray': [2, 1.6] }),
      { id: 'street-names', type: 'symbol', source: 'base', 'source-layer': 'roads', minzoom: 14, filter: ['all', ['!=', 'n', ''], ['!=', 'r', 1]],
        layout: { 'symbol-placement': 'line', 'text-field': ['get', 'n'], 'text-font': FONT, 'text-size': 12.5, 'symbol-sort-key': ['-', 0, ['get', 'r']] }, paint: text('#5c6b66') },
      labels('nature', ['==', 'w', 4], 12.5, '#3c7a4c', { 'text-padding': 12 }),
      labels('areas', ['in', 'w', 2, 3], 13.5, '#566b66', { 'text-padding': 8 }),
      labels('towns', ['<=', 'w', 1], 17, '#14302b'),
      // The ride goes over the place names, whose outlines would otherwise break it up.
      { id: 'others', type: 'line', source: 'others', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#6f867e', 'line-width': 3 } },
      { id: 'ride-edge', type: 'line', source: 'ride', filter: ['has', 'level'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#fff', 'line-width': 8 } },
      { id: 'ride', type: 'line', source: 'ride', filter: ['has', 'level'], layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': ['match', ['get', 'level'], 0, LEVELS[0].color, 1, LEVELS[1].color, LEVELS[2].color], 'line-width': 5 } },
      { id: 'loose', type: 'line', source: 'ride', filter: ['has', 'loose'], minzoom: 12.5, paint: { 'line-color': '#fff', 'line-width': 2, 'line-dasharray': [1, 1.4] } },
      { id: 'back', type: 'line', source: 'back', layout: { 'line-cap': 'round' }, paint: { 'line-color': '#2272d6', 'line-width': 4, 'line-dasharray': [0.1, 2] } },
      { id: 'ways', type: 'symbol', source: 'ride', filter: ['has', 'level'], minzoom: 13.5,
        layout: { 'symbol-placement': 'line', 'symbol-spacing': 110, 'icon-image': 'arrow', 'icon-size': 0.5, 'icon-allow-overlap': true } },
    ],
  };
}

// A small white arrow that shows which way round to ride.
function arrow() {
  const canvas = Object.assign(document.createElement('canvas'), { width: 32, height: 32 }), x = canvas.getContext('2d');
  x.strokeStyle = '#fff';
  x.lineWidth = 6;
  x.lineCap = x.lineJoin = 'round';
  x.beginPath();
  x.moveTo(11, 7);
  x.lineTo(21, 16);
  x.lineTo(11, 25);
  x.stroke();
  return x.getImageData(0, 0, 32, 32);
}

const feature = (points, properties) => ({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates: points } });

export async function createMap(region, { onPick, onChoose }) {
  await document.fonts.load('600 14px Figtree').catch(() => {});
  maplibregl.setWorkerUrl(new URL('../vendor/maplibre/maplibre-gl-worker.mjs', import.meta.url).href);
  maplibregl.addProtocol('pmtiles', new window.pmtiles.Protocol().tile);
  const [w, s, e, n] = region.bbox;
  const map = new maplibregl.Map({ container: 'map', style: style(region), center: region.center, zoom: 11.6, minZoom: 9, maxZoom: 18,
    maxBounds: [[w - 0.25, s - 0.2], [e + 0.25, n + 0.2]], dragRotate: false, pitchWithRotate: false, attributionControl: false });
  map.addControl(new maplibregl.AttributionControl({ compact: false }), 'top-right');
  map.touchZoomRotate.disableRotation();
  const pins = {};
  let popup, picked = null, moved = null, rider = null; // moved is set while riding
  map.on('movestart', (event) => { if (moved && event.originalEvent) moved(); });
  map.on('click', (event) => {
    if (picked) return picked([event.lngLat.lng, event.lngLat.lat]);
    if (moved) return;
    const other = map.getLayer('others') && map.queryRenderedFeatures([[event.point.x - 12, event.point.y - 12], [event.point.x + 12, event.point.y + 12]], { layers: ['others'] })[0];
    if (other) return onChoose(other.properties.index);
    const at = [event.lngLat.lng, event.lngLat.lat], box = document.createElement('div');
    box.style.cssText = 'display:flex;gap:6px';
    for (const [which, label] of [['start', 'Start here'], ['end', 'Go here']]) {
      const button = Object.assign(document.createElement('button'), { type: 'button', textContent: label });
      button.onclick = () => { popup.remove(); onPick(which, at); };
      box.append(button);
    }
    popup?.remove();
    popup = new maplibregl.Popup({ closeButton: false, maxWidth: 'none' }).setLngLat(event.lngLat).setDOMContent(box).addTo(map);
  });
  const loaded = new Promise((done) => map.once('load', () => { map.addImage('arrow', arrow()); done(); }));

  return {
    map,
    pin(which, at) {
      pins[which]?.remove();
      delete pins[which];
      if (!at) return;
      const element = Object.assign(document.createElement('div'), { className: `pin ${which}` });
      pins[which] = new maplibregl.Marker({ element }).setLngLat(at).addTo(map);
    },
    /** Hand the next taps to a function instead of asking what the spot is for; null goes back to asking. */
    picking(onPicked) {
      picked = onPicked;
      popup?.remove();
      map.resize();
    },
    go: (at, zoom = 14) => map.resize().easeTo({ center: at, zoom: Math.max(map.getZoom(), zoom) }),
    bearing: () => map.getBearing(),
    /** Start riding, with a function to call when the rider moves the map by hand, or stop with null. */
    riding(onMoved) {
      moved = onMoved;
      popup?.remove();
      rider?.remove();
      rider = null;
      map.resize();
      if (!moved) {
        map.jumpTo({ bearing: 0 });
        this.wayBack(null);
      }
    },
    /** Show the rider. When following, keep them low on the screen with the way ahead above. */
    rider(at, heading, following) {
      if (!moved) return;
      if (!rider) {
        const element = Object.assign(document.createElement('div'), { className: 'rider' });
        element.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7 17-7-4-7 4z"/></svg>';
        rider = new maplibregl.Marker({ element, rotationAlignment: 'map' }).setLngLat(at).addTo(map);
        if (following) map.jumpTo({ center: at, zoom: RIDE_ZOOM, bearing: heading });
      }
      rider.setLngLat(at).setRotation(heading);
      if (following) map.easeTo({ center: at, bearing: heading, zoom: RIDE_ZOOM, offset: [0, map.getContainer().clientHeight * 0.18], duration: 900, easing: (t) => t });
    },
    /** A dotted line between two points, for getting back to the ride. */
    async wayBack(points) {
      await loaded;
      map.getSource('back').setData(points ? feature(points, {}) : empty);
    },
    async draw(rides, chosen, fit) {
      await loaded;
      for (const id of ['nature', 'areas', 'towns']) map.setPaintProperty(id, 'text-opacity', rides.length ? 0.55 : 1);
      map.getSource('others').setData({ type: 'FeatureCollection',
        features: rides.map((r, index) => feature(r.points, { index })).filter((f) => f.properties.index !== chosen) });
      const ride = rides[chosen];
      map.getSource('ride').setData({ type: 'FeatureCollection', features: ride ? [
        ...ride.pieces.map((p) => feature(p.points, { level: levelOf(p.level) })),
        ...ride.notes.filter((x) => ['gravel', 'rough', 'unknown'].includes(x.kind)).map((x) => feature(x.points, { loose: 1 })),
      ] : [] });
      if (fit && ride) this.fit(rides.flatMap((r) => r.points));
    },
    fit(points, most = 16) {
      map.resize(); // the sheet may just have changed height
      const box = new maplibregl.LngLatBounds(points[0], points[0]);
      points.forEach((p) => box.extend(p));
      map.fitBounds(box, { padding: { top: 64, bottom: 44, left: 40, right: 40 }, maxZoom: most, duration: 500 });
    },
  };
}
