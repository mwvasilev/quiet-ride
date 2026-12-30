// Runs the ride finder on Ottawa, Gatineau and the towns around them, which have a page and a map of their own. The places used here are public ones.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import * as net from '../js/graph.js';
import { findRides } from '../js/finder.js';
import { placeSearch } from '../js/places.js';

const file = (name) => new URL(`../${name}`, import.meta.url);
const raw = zlib.gunzipSync(fs.readFileSync(file('data/ottawa.graph.gz')));
const g = net.decode(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
const read = (name) => JSON.parse(fs.readFileSync(file(`data/${name}`)));
const HILL = [-75.698, 45.424], WESTBORO = [-75.7555, 45.391], AYLMER = [-75.843, 45.396], CHELSEA = [-75.78, 45.5], WAKEFIELD = [-75.927, 45.638], ORLEANS = [-75.515, 45.475],
  STITTSVILLE = [-75.92, 45.258], CARLETON_PLACE = [-76.143, 45.138], ALMONTE = [-76.195, 45.227], SMITHS_FALLS = [-76.021, 44.902], ARNPRIOR = [-76.354, 45.434], RENFREW = [-76.685, 45.472],
  PEMBROKE = [-77.11, 45.826], BOURGET = [-75.155, 45.433], VANKLEEK_HILL = [-74.65, 45.518], OSGOODE = [-75.6, 45.146], MOONEYS_BAY = [-75.695, 45.37], BRISTOL = [-76.47, 45.535],
  WALTHAM = [-76.92, 45.915], GRACEFIELD = [-76.055, 46.095], MESSINES = [-76.022, 46.24];

function ask(more, prefs) {
  const answer = findRides(g, { bike: 'electric-trailer', ...more, prefs });
  assert.ok(answer.rides?.length, `no rides: ${answer.problem}`);
  for (const r of answer.rides) {
    for (let i = 1; i < r.path.length; i++) assert.equal(net.headOf(answer.graph, r.path[i - 1]), net.tail(answer.graph, r.path[i]), 'gap in the ride');
    assert.equal(r.rough, 0, 'rough trail without asking');
  }
  return answer;
}
const on = ({ graph, rides: [r] }, name) => r.path.filter((d) => name.test(net.streetName(graph, d))).reduce((sum, d) => sum + net.metres(graph, d), 0);

test('trips in town follow the river and the canal, on both sides and across the bridges', () => {
  for (const [start, end, name, most] of [[HILL, WESTBORO, /Ottawa River Pathway/, 1.7], [HILL, AYLMER, /Voyageurs/, 1.6], [HILL, MOONEYS_BAY, /Rideau/, 1.7], [HILL, ORLEANS, /Ottawa River Pathway/, 1.8]]) {
    const { graph, rides } = ask({ start, end }), [r] = rides;
    const shares = rides.map((ride) => on({ graph, rides: [ride] }, name) / ride.metres); // the canal is close to a tie with the quiet streets beside it
    assert.ok(Math.max(...shares) > 0.3, `${shares} of the rides on ${name}`);
    assert.ok(r.metres < most * net.between(g, start, end), `${r.metres} m`);
    assert.ok(r.kinds[5] < 0.05 * r.metres, `${r.kinds[5]} of ${r.metres} m of busy road`);
  }
});

test('the regional rail trails are there, and used from town to town', () => {
  for (const [start, end, name] of [
    [STITTSVILLE, CARLETON_PLACE, /Trans.Canada/], [CARLETON_PLACE, ALMONTE, /Ottawa Valley/], [ALMONTE, ARNPRIOR, /Ottawa Valley/], [CARLETON_PLACE, SMITHS_FALLS, /Ottawa Valley/],
    [ARNPRIOR, RENFREW, /CN Trail|McNab/], [RENFREW, PEMBROKE, /Algonquin/], [ORLEANS, BOURGET, /Prescott/], [BOURGET, VANKLEEK_HILL, /Prescott/], [OSGOODE, MOONEYS_BAY, /Osgoode/],
    [CHELSEA, WAKEFIELD, /Voie Verte/], [BRISTOL, WALTHAM, /PPJ/], [GRACEFIELD, MESSINES, /Draveurs/]]) {
    const answer = ask({ start, end });
    assert.ok(on(answer, name) > 0.5 * answer.rides[0].metres, `${on(answer, name)} of ${answer.rides[0].metres} m on ${name}`);
  }
});

test('loops from both sides of the river', () => {
  for (const start of [HILL, AYLMER, ORLEANS]) {
    const [r] = ask({ start, km: 30 }).rides;
    assert.ok(Math.abs(r.metres / 30000 - 1) <= 0.121, `${r.metres} m`);
    assert.ok(r.kinds[5] < 0.05 * r.metres, `${r.kinds[5]} m of busy road`);
  }
});

test('addresses and places are found in English and in French', () => {
  const find = placeSearch([...read('ottawa.places.json'), ...read('ottawa.businesses.json')], read('ottawa.addresses.json'));
  const first = (q) => find(q, HILL)[0]?.name || '';
  for (const q of ['25 rue laurier', '25 Rue Laurier, Gatineau, QC', '25 laurier hull', '25 rue laurier gatineau quebec']) assert.equal(first(q), '25 Rue Laurier, Gatineau', q);
  assert.equal(first('510 boul maloney est'), '510 Boulevard Maloney Est, Gatineau');
  assert.equal(first('1 rideau st ottawa on'), '1 Rideau St, Ottawa');
  assert.match(first('250 centrum blvd orleans'), /^250 Centrum Blvd, Orléans/);
  assert.match(first("47 chemin old chelsea"), /^47 Chemin d'Old Chelsea, Chelsea/);
  assert.match(first('100 rue principale gatineau'), /Rue Principale, Gatineau$/); // there is no 100, except in other towns
  assert.match(first('gatineau park'), /Gatineau/);
  assert.match(first('kanata'), /^Kanata/);
  assert.match(first('hopital montfort'), /Montfort/);
  assert.match(first('byward market'), /^By ?[Ww]ard Market/);
  assert.equal(first('gatineau'), 'Gatineau');
});

test('the Ottawa region has all its files', () => {
  const [region] = read('ottawa.regions.json'), conf = JSON.parse(fs.readFileSync(file('tools/regions.json'))).ottawa;
  assert.deepEqual([region.bbox, region.area, region.center], [conf.bbox, conf.area, conf.center]);
  for (const key of ['graph', 'places', 'businesses', 'addresses']) assert.ok(fs.existsSync(file(region[key])), region[key]);
});

test('traffic counts are used in Ottawa, in Gatineau and on Quebec’s highways', () => {
  const counted = ([x0, y0], [x1, y1]) => { // the share of the busy roads in a box that have a count
    let all = 0, some = 0;
    for (let e = 0; e < g.count.length; e++) {
      const x = g.lon[g.a[e]] / 1e5, y = g.lat[g.a[e]] / 1e5;
      if (x < x0 || x > x1 || y < y0 || y > y1 || net.calm(g, e * 2) !== net.BUSY) continue;
      all += g.len[e];
      if (g.count[e]) some += g.len[e];
    }
    return some / all;
  };
  for (const [name, box, least] of [['Ottawa', [[-75.72, 45.39], [-75.66, 45.42]], 0.25], ['Gatineau', [[-75.73, 45.45], [-75.66, 45.49]], 0.5], ['Low to Gracefield', [[-76.1, 45.8], [-75.9, 46.1]], 0.5]])
    assert.ok(counted(...box) > least, `${name}: ${counted(...box)}`);
});
