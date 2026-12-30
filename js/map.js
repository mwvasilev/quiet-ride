import * as maplibregl from '../vendor/maplibre/maplibre-gl.mjs';
import { place } from './place.js';

// The two looks. Metal mode is the dark one: its map is nearly black, so its road colours are softer
// than they could be, or a whole city of them is too much to look at.
// kinds: one colour for each of KINDS, below. roads: how strongly Colour roads draws lanes and paths, quiet streets, and streets with traffic.
const LOOKS = {
  lemon: { kinds: ['#12805f', '#12a5b5', '#7a52cc', '#86c440', '#f2b01e', '#d6452b'], roads: [1, 1, 1],
    land: '#f1f1ea', farm: '#eaedd6', wood: '#d3e4c6', green: '#d9eacb', beach: '#f3e7bf', water: '#b5dbe9',
    service: '#fff', edge: '#d8d8cd', street: '#fff', collector: '#fff', far: '#fff', main: '#f8e9c3', path: '#74ab8c',
    street_name: '#5c6b66', nature: '#3c7a4c', area: '#566b66', town: '#14302b', halo: '#fffffa',
    other: '#8d9692', outline: '#14302b', faded: '#5f6f6a', loose: '#fff', arrow: '#fff', back: '#2272d6' },
  metal: { kinds: ['#45b08a', '#55bfd0', '#a48fdc', '#a9c077', '#d3a24c', '#cc6350'], roads: [0.9, 0.32, 0.5],
    land: '#171615', farm: '#1c1d18', wood: '#1a2219', green: '#1c251a', beach: '#2a2619', water: '#070d12',
    service: '#2a2826', edge: '#0d0c0c', street: '#35322f', collector: '#403c38', far: '#4a4540', main: '#5a5046', path: '#4f8a6c',
    street_name: '#aaa59b', nature: '#86b08c', area: '#aaa59b', town: '#f4f1ea', halo: '#0d0c0c',
    other: '#8a857c', outline: '#000', faded: '#8a857c', loose: '#000', arrow: '#000', back: '#6cb0ff' },
};
// The kinds of road, in the order that look() in js/finder.js numbers them. The page uses the same colours as the map.
export const KINDS = ['Path or trail', 'Separated lane', 'Painted lane', 'Quiet street', 'Some traffic', 'Busy, no lane']
  .map((name, k) => ({ name, color: `var(--road-${k})` }));
const RIDE_ZOOM = 16.4; // about 400 m of road ahead on a phone
const FONT = ['Figtree', 'sans-serif'];
const wide = (...stops) => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops];
const byKind = ({ kinds }) => ['match', ['get', 'level'], ...kinds.slice(1).flatMap((color, i) => [i + 1, color]), kinds[0]];
const empty = { type: 'FeatureCollection', features: [] };

// One map lies under every region and the sea and land between them. Only the parts in view are downloaded.
const BASE = { url: place.map, bounds: place.bounds };
const mapUrl = () => new URL(BASE.url, document.baseURI).href;

function style(regions, c) {
  const color = byKind(c), text = (color) => ({ 'text-color': color, 'text-halo-color': c.halo, 'text-halo-width': 1.6 });
  const roads = (id, filter, color, width, more = {}) => ({ id, type: 'line', source: 'base', 'source-layer': 'roads', filter,
    layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': width, ...more } });
  const labels = (id, filter, size, color, more = {}) => ({ id, type: 'symbol', source: 'base', 'source-layer': 'labels', filter,
    layout: { 'text-field': ['get', 'n'], 'text-font': FONT, 'text-size': size, 'text-max-width': 7, 'symbol-sort-key': ['get', 'w'], ...more }, paint: text(color) });
  const due = ['<=', ['coalesce', ['get', 'z'], 0], ['zoom']]; // z: the zoom a place is named from
  const green = (k, color) => ({ id: `green-${k}`, type: 'fill', source: 'base', 'source-layer': 'green', filter: ['==', 'k', k], paint: { 'fill-color': color, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 10, 0.5, 13, 1] } });
  return {
    version: 8,
    sources: {
      base: { type: 'vector', url: `pmtiles://${mapUrl()}`, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' },
      ...Object.fromEntries(regions.flatMap((_, i) => [`streets${i}`, `network${i}`].map((id) => [id, { type: 'geojson', data: empty, tolerance: 0.6 }]))),
      others: { type: 'geojson', data: empty },
      back: { type: 'geojson', data: empty },
      ride: { type: 'geojson', data: empty },
      lit: { type: 'geojson', data: empty },
    },
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': c.land } },
      ...['farm', 'wood', 'green', 'beach'].map((k) => green(k, c[k])),
      { id: 'water', type: 'fill', source: 'base', 'source-layer': 'water', paint: { 'fill-color': c.water } },
      roads('service', ['==', 'r', 1], c.service, wide(14, 1, 18, 6)),
      roads('edge', ['>=', 'r', 2], c.edge, wide(11, 0.8, 14, 4.2, 18, 20)),
      roads('local', ['==', 'r', 2], c.street, wide(12, 0.6, 14, 2.8, 18, 17)),
      roads('collector', ['==', 'r', 3], c.collector, wide(11, 1, 14, 4, 18, 20)),
      roads('main', ['>=', 'r', 4], ['interpolate', ['linear'], ['zoom'], 11, c.far, 14, c.main], wide(8, 0.6, 11, 1.6, 14, 5, 18, 24)),
      roads('paths', ['==', 'r', 0], c.path, wide(12, 0.8, 14, 1.5, 18, 4), { 'line-dasharray': [2, 1.6] }),
      // Every road by its kind, when that is switched on. Quiet streets are thin, or they would hide the rest.
      // Lanes go on top of the busy road they run beside.
      ...regions.map((_, i) => ({ id: `streets${i}`, type: 'line', source: `streets${i}`, minzoom: 11.5, layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': wide(11, 0.5, 14, 2, 18, 9) } })),
      ...regions.map((_, i) => ({ id: `network${i}`, type: 'line', source: `network${i}`, layout: { visibility: 'none', 'line-sort-key': ['-', 0, ['get', 'level']], 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': wide(10, 1, 14, 3.4, 18, 12) } })),
      { id: 'street-names', type: 'symbol', source: 'base', 'source-layer': 'roads', minzoom: 14, filter: ['all', ['!=', ['get', 'n'], ''], ['in', ['get', 'r'], ['literal', [0, 2]]]],
        layout: { 'symbol-placement': 'line', 'text-field': ['get', 'n'], 'text-font': FONT, 'text-size': 12.5, 'symbol-sort-key': ['-', 0, ['get', 'r']] }, paint: text(c.street_name) },
      labels('nature', ['all', ['==', ['get', 'w'], 4], due], 12.5, c.nature, { 'text-padding': 12, 'symbol-sort-key': ['get', 's'] }),
      // Main streets are what people find their way by, so they are named from further out, and before parks.
      { id: 'main-names', type: 'symbol', source: 'base', 'source-layer': 'roads', minzoom: 12, filter: ['all', ['!=', ['get', 'n'], ''], ['>=', ['get', 'r'], ['step', ['zoom'], 4, 13, 3]]],
        layout: { 'symbol-placement': 'line', 'symbol-spacing': 400, 'text-field': ['get', 'n'], 'text-font': FONT, 'text-size': 12.5, 'text-padding': 6, 'symbol-sort-key': ['-', 0, ['get', 'r']] }, paint: text(c.street_name) },
      labels('areas', ['all', ['in', ['get', 'w'], ['literal', [2, 3]]], due], 13.5, c.area, { 'text-padding': 8, 'symbol-sort-key': ['coalesce', ['get', 's'], 0] }),
      labels('towns', ['<=', 'w', 1], ['step', ['get', 'z'], 17, 9, 15.5, 10, 14], c.town, { 'symbol-sort-key': ['get', 's'] }), // z: the zoom it is named from, s: the bigger the town, the lower
      // The ride goes over the place names, whose outlines would otherwise break it up.
      { id: 'others', type: 'line', source: 'others', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': c.other, 'line-width': 2.5, 'line-opacity': 0.75 } },
      // The part someone tapped gets a wide white border, which leaves its own colour to be read.
      ...[['lit-edge', c.outline, 22], ['lit', '#fff', 17]].map(([id, color, width]) => ({ id, type: 'line', source: 'lit',
        layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': width } })),
      { id: 'ride-edge', type: 'line', source: 'ride', filter: ['has', 'level'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': c.outline, 'line-width': 9 } },
      { id: 'ride', type: 'line', source: 'ride', filter: ['has', 'level'], layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': color, 'line-width': 5 } },
      // Drawn only while one kind of road is picked out: the rest of the ride fades, and short stretches stay easy to spot.
      { id: 'ride-lit-edge', type: 'line', source: 'ride', filter: ['==', 'level', -1], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': c.outline, 'line-width': 13 } },
      { id: 'ride-lit', type: 'line', source: 'ride', filter: ['==', 'level', -1], layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': color, 'line-width': 8 } },
      { id: 'loose', type: 'line', source: 'ride', filter: ['has', 'loose'], minzoom: 12.5, paint: { 'line-color': c.loose, 'line-width': 2, 'line-dasharray': [1, 1.4] } },
      { id: 'back', type: 'line', source: 'back', layout: { 'line-cap': 'round' }, paint: { 'line-color': c.back, 'line-width': 4, 'line-dasharray': [0.1, 2] } },
      { id: 'ways', type: 'symbol', source: 'ride', filter: ['has', 'level'], minzoom: 13.5,
        layout: { 'symbol-placement': 'line', 'symbol-spacing': 110, 'icon-size': 0.5, 'icon-allow-overlap': true, 'icon-image': 'arrow' } },
    ],
  };
}

// A small arrow that shows which way round to ride.
function arrow(color) {
  const canvas = Object.assign(document.createElement('canvas'), { width: 32, height: 32 }), x = canvas.getContext('2d');
  x.strokeStyle = color;
  x.lineWidth = 6;
  x.lineCap = x.lineJoin = 'round';
  x.beginPath();
  x.moveTo(11, 7);
  x.lineTo(21, 16);
  x.lineTo(11, 25);
  x.stroke();
  return x.getImageData(0, 0, 32, 32);
}

// GitHub's servers hold the same file with different times, so their ETags ("time-size") differ. By ETag, the map would look as if
// it kept changing, and pieces of it would stay blank. So a map file has only changed if its size has.
export function mapFile(url, { FetchSource, EtagMismatch, PMTiles } = window.pmtiles) {
  class MapFile extends FetchSource {
    async getBytes(offset, length, signal, known) {
      const got = await super.getBytes(offset, length, signal);
      const size = got.etag?.split('-').pop();
      if (known && size && size !== known) {
        this.mustReload = true;
        throw new EtagMismatch('The map file has changed');
      }
      return { ...got, etag: size };
    }
  }
  return new PMTiles(new MapFile(url));
}

const feature = (points, properties) => ({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates: points } });

export async function createMap(regions, region, { onPick, canStop, onChoose, onRemove, canRemove, look }) {
  let colours = LOOKS[look], litKind = null; // litKind: the kind of road picked out along the ride
  const paintPage = () => colours.kinds.forEach((color, k) => document.documentElement.style.setProperty(`--road-${k}`, color));
  paintPage();
  await document.fonts.load('600 14px Figtree').catch(() => {});
  maplibregl.setWorkerUrl(new URL('../vendor/maplibre/maplibre-gl-worker.mjs', import.meta.url).href);
  const protocol = new window.pmtiles.Protocol();
  protocol.add(mapFile(mapUrl()));
  maplibregl.addProtocol('pmtiles', protocol.tile);
  const map = new maplibregl.Map({ container: 'map', style: style(regions, colours), center: region.center, zoom: 11.6, minZoom: 8, maxZoom: 18,
    maxBounds: BASE.bounds, dragRotate: false, pitchWithRotate: false, attributionControl: false });
  map.addControl(new maplibregl.AttributionControl({ compact: false }), 'top-right');
  map.touchZoomRotate.disableRotation();
  const pins = {};
  let stopPins = [];
  let popup, picked = null, moved = null, tapped = null, rider = null; // moved and tapped are set while riding
  // The panel changes height just after a ride or a place is shown, and a map that changes size drops the move it was making.
  // So make that move again, unless the map has been moved by hand since.
  let aim = null;
  map.on('resize', () => aim?.(0));
  map.on('movestart', (event) => { if (event.originalEvent) aim = null; });
  const show = (move) => { aim = null; map.resize(); move(500); aim = move; };
  map.on('movestart', (event) => { if (moved && event.originalEvent) moved(); });
  map.on('click', (event) => {
    if (picked) return picked([event.lngLat.lng, event.lngLat.lat]);
    if (moved) {
      const { lng, lat } = event.lngLat, edge = map.unproject([event.point.x + 24, event.point.y]); // a finger is about this wide
      return tapped([lng, lat], new maplibregl.LngLat(lng, lat).distanceTo(edge));
    }
    const other = map.getLayer('others') && map.queryRenderedFeatures([[event.point.x - 12, event.point.y - 12], [event.point.x + 12, event.point.y + 12]], { layers: ['others'] })[0];
    if (other) return onChoose(other.properties.index);
    const at = [event.lngLat.lng, event.lngLat.lat], box = document.createElement('div');
    box.className = 'choices';
    for (const [which, label] of [['start', 'Start here'], ['end', 'Go here'], ...(canStop() ? [['via', 'Add a stop']] : [])]) {
      const button = Object.assign(document.createElement('button'), { type: 'button', className: which === 'via' ? 'via' : '', textContent: label });
      button.onclick = () => { popup.remove(); onPick(which, at); };
      box.append(button);
    }
    ask(event.lngLat, box);
  });
  function ask(at, box) { // below the buttons along the top of the map
    popup?.remove();
    popup = new maplibregl.Popup({ closeButton: false, maxWidth: 'none', padding: { top: 72, right: 8, bottom: 0, left: 8 } }).setLngLat(at).setDOMContent(box).addTo(map);
  }
  // How far below the middle to keep the rider: low on the screen, but clear of the bar along the bottom.
  const low = () => {
    const h = map.getContainer().clientHeight, bar = document.getElementById('ride-bar').offsetTop;
    return Math.min(h * 0.18, bar - 50 - h / 2);
  };
  // With north up the way ahead can be on any side, so keep them midway between the turn and the bar.
  const midway = () => (document.getElementById('turn').offsetHeight + document.getElementById('ride-bar').offsetTop - map.getContainer().clientHeight) / 2;
  const loaded = new Promise((done) => map.once('load', () => { map.addImage('arrow', arrow(colours.arrow)); done(); }));

  // Not while riding, when only the way ahead matters.
  let coloured = false, drawn = false; // drawn: whether a ride is on the map
  const networks = regions.flatMap((_, i) => [`streets${i}`, `network${i}`]);
  // Behind a ride only the paths and lanes are left, and faintly, so that the ride is what stands out.
  const paintNetworks = () => {
    const [lanes, quiet, traffic] = colours.roads;
    for (const id of networks) {
      map.setFilter(id, litKind !== null ? ['==', 'level', litKind] : drawn ? ['<', 'level', 3] : null);
      map.setPaintProperty(id, 'line-opacity', drawn ? 0.35 : ['match', ['get', 'level'], [0, 1, 2], lanes, 3, quiet, traffic]);
    }
  };
  loaded.then(paintNetworks);
  const showNetwork = () => { for (const id of networks) map.setLayoutProperty(id, 'visibility', coloured && !moved ? 'visible' : 'none'); };

  return {
    map,
    pin(which, at) {
      pins[which]?.remove();
      delete pins[which];
      if (!at) return;
      const element = Object.assign(document.createElement('div'), { className: `pin ${which}` });
      pins[which] = new maplibregl.Marker({ element }).setLngLat(at).addTo(map);
    },
    /** Show the stops on the way: { at, name, number }, with no number until a ride says in which order they come. */
    stops(list) {
      for (const pin of stopPins) pin.remove();
      popup?.remove();
      stopPins = list.map(({ at, name, number }, i) => {
        const element = Object.assign(document.createElement('div'), { className: 'pin stop', textContent: number || '' });
        element.addEventListener('click', (event) => {
          if (picked || moved) return; // the tap is for the map
          event.stopPropagation();
          const box = Object.assign(document.createElement('div'), { className: 'choices' });
          const button = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Remove stop' });
          button.onclick = () => { popup.remove(); onRemove(i); };
          box.append(Object.assign(document.createElement('span'), { textContent: name }), ...(canRemove() ? [button] : []));
          ask(at, box);
        });
        return new maplibregl.Marker({ element }).setLngLat(at).addTo(map);
      });
    },
    /** Hand the next taps to a function instead of asking what the spot is for; null goes back to asking. */
    picking(onPicked) {
      picked = onPicked;
      popup?.remove();
      map.resize();
    },
    go(at, zoom = 14) {
      const close = Math.max(map.getZoom(), zoom);
      show((duration) => map.easeTo({ center: at, zoom: close, duration }));
    },
    bearing: () => map.getBearing(),
    /**
     * Start riding, with functions to call when the rider moves the map by hand, and when they tap it,
     * with the spot and how many metres a finger covers. Stop with null.
     */
    riding(onMoved, onTapped = null) {
      moved = onMoved;
      loaded.then(showNetwork);
      tapped = onTapped;
      aim = null;
      popup?.remove();
      rider?.remove();
      rider = null;
      map.resize();
      map.touchZoomRotate[moved ? 'enableRotation' : 'disableRotation'](); // twist with two fingers
      if (!moved) {
        map.jumpTo({ bearing: 0 });
        this.wayBack(null);
      }
    },
    /** Call a function with the map's direction whenever it turns. */
    onTurn: (call) => map.on('rotate', () => call(map.getBearing())),
    /** Show the rider, with an arrow if we know which way they face. up: the direction to put at the top, or null to leave the map be. */
    rider(at, heading, up, { north = false, duration = 900 } = {}) {
      if (!moved) return;
      if (!rider) {
        const element = Object.assign(document.createElement('div'), { className: 'rider' });
        element.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7 17-7-4-7 4z"/></svg>';
        rider = new maplibregl.Marker({ element, rotationAlignment: 'map' }).setLngLat(at).addTo(map);
        duration = 0;
      }
      rider.setLngLat(at).setRotation(heading ?? 0);
      rider.getElement().classList.toggle('unsure', heading === null);
      if (up !== null) map.easeTo({ center: at, bearing: up, zoom: RIDE_ZOOM, offset: [0, north ? midway() : low()], duration, easing: (t) => t });
    },
    /** Pick out one kind of road along the chosen ride, by its number in KINDS, or null for none. */
    async showOnly(kind) {
      await loaded;
      const on = kind !== null;
      litKind = kind;
      paintNetworks();
      for (const id of ['ride-lit-edge', 'ride-lit']) map.setFilter(id, ['==', 'level', on ? kind : -1]);
      map.setPaintProperty('ride-edge', 'line-opacity', on ? 0 : 1);
      map.setPaintProperty('ride', 'line-color', on ? colours.faded : byKind(colours));
      map.setPaintProperty('ride', 'line-width', on ? 3 : 5);
      map.setPaintProperty('others', 'line-opacity', on ? 0 : 0.75);
      map.setLayoutProperty('loose', 'visibility', on ? 'none' : 'visible');
    },
    /** Change between the looks, keeping whatever is drawn. */
    async look(name) {
      colours = LOOKS[name];
      paintPage();
      await loaded;
      if (colours !== LOOKS[name]) return; // changed again since
      for (const { id, paint } of style(regions, colours).layers) {
        for (const [property, value] of Object.entries(paint || {})) if (property.endsWith('-color')) map.setPaintProperty(id, property, value);
      }
      paintNetworks();
      if (litKind !== null) map.setPaintProperty('ride', 'line-color', colours.faded);
      map.updateImage('arrow', arrow(colours.arrow));
    },
    loaded,
    /** A dotted line between two points, for getting back to the ride. */
    async wayBack(points) {
      await loaded;
      map.getSource('back').setData(points ? feature(points, {}) : empty);
    },
    /** Pick out a part of the ride, or nothing with null. */
    /** Colour every road by its kind, or stop. */
    async network(on) {
      coloured = on;
      await loaded;
      showNetwork();
    },
    /** The roads of one region to colour, from the files that js/worker.js makes. */
    async addNetwork(region, files) {
      await loaded;
      map.getSource(`streets${regions.indexOf(region)}`).setData(files.streets);
      map.getSource(`network${regions.indexOf(region)}`).setData(files.rest);
    },
    /** The regions on the screen now, and a function to call whenever the map has moved. */
    inView() {
      const b = map.getBounds();
      return regions.filter(({ bbox: [w, s, e, n] }) => b.getWest() < e && b.getEast() > w && b.getSouth() < n && b.getNorth() > s);
    },
    onMoved: (call) => map.on('moveend', call),
    async light(points) {
      await loaded;
      map.getSource('lit').setData(points ? feature(points, {}) : empty);
    },
    async draw(rides, chosen, fit) {
      await loaded;
      this.light(null);
      for (const id of ['nature', 'areas', 'towns']) map.setPaintProperty(id, 'text-opacity', rides.length ? 0.55 : 1);
      map.getSource('others').setData({ type: 'FeatureCollection',
        features: rides.map((r, index) => feature(r.points, { index })).filter((f) => f.properties.index !== chosen) });
      const ride = rides[chosen];
      drawn = !!ride;
      paintNetworks();
      map.getSource('ride').setData({ type: 'FeatureCollection', features: ride ? [
        ...ride.pieces.map((p) => feature(p.points, { level: p.level })),
        ...ride.notes.filter((x) => ['gravel', 'rough', 'unknown'].includes(x.kind)).map((x) => feature(x.points, { loose: 1 })),
      ] : [] });
      if (fit && ride) this.fit(rides.flatMap((r) => r.points));
    },
    /** Show a set of points. While riding, that is between the turn and the bar, without turning the map. */
    fit(points, most = 16) {
      const box = new maplibregl.LngLatBounds(points[0], points[0]);
      points.forEach((p) => box.extend(p));
      if (moved) {
        const top = document.getElementById('turn').offsetHeight + 40, bottom = map.getContainer().clientHeight - document.getElementById('ride-bar').offsetTop + 100;
        return void map.fitBounds(box, { padding: { top, bottom, left: 40, right: 40 }, bearing: map.getBearing(), maxZoom: most, duration: 500 });
      }
      show((duration) => map.fitBounds(box, { padding: { top: 64, bottom: 36, left: 28, right: 28 }, maxZoom: most, duration }));
    },
  };
}
