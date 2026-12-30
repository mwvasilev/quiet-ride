// Each page has a map of its own: the front page has BC, and toronto/ has Toronto. The pages at vancouver/ and
// vancouver-island/ use the front page's map and start in their part of it. The page says which with data-place on <html>.
const PLACES = {
  bc: { regions: 'data/regions.json', map: 'data/map.pmtiles', bounds: [[-124.2, 48.1], [-121.5, 49.7]], page: './', keys: '' },
  toronto: { regions: 'data/toronto.regions.json', map: 'data/toronto.map.pmtiles', bounds: [[-80.4, 43.0], [-78.3, 44.6]], page: 'toronto/', keys: '-toronto' },
};
const NAMES = { bc: 'BC', toronto: 'Toronto' };
const here = globalThis.document?.documentElement.dataset.place || 'bc'; // the tests have no page
export const place = PLACES[here];

/** The other page whose map a spot is on, as { name, page }, if there is one. */
export function elsewhere([lon, lat]) {
  const other = Object.keys(PLACES).find((id) => {
    const [[west, south], [east, north]] = PLACES[id].bounds;
    return id !== here && lon > west && lon < east && lat > south && lat < north;
  });
  return other && { id: other, name: NAMES[other], page: PLACES[other].page };
}
