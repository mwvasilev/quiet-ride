// Write each area's page from index.html, so that there is only one page to edit. Run it after changing index.html.
// usage: node tools/build_pages.mjs
import fs from 'node:fs';

const root = new URL('../', import.meta.url);
/** The areas on the first screen: address -> which map (js/place.js), which region of it, and what to call it. */
export const AREAS = {
  vancouver: { place: 'bc', region: 'vancouver', name: 'Vancouver', where: 'around Vancouver' },
  'squamish-whistler': { place: 'bc', region: 'squamish', name: 'Squamish and Whistler', where: 'around Squamish and Whistler' },
  'vancouver-island': { place: 'bc', region: 'victoria', name: 'Vancouver Island', where: 'on Vancouver Island' },
  toronto: { place: 'toronto', region: 'toronto', name: 'Toronto', where: 'around Toronto' },
  ottawa: { place: 'ottawa', region: 'ottawa', name: 'Ottawa', where: 'around Ottawa and Gatineau' },
};
/** The front page turned into an area's: the same page, starting there without asking where to ride. */
export function areaPage(page, { place, region, name, where }) {
  const swap = (from, to) => {
    if (page.split(from).length !== 2) throw new Error(`Expected once in index.html: ${from}`);
    page = page.replace(from, () => to);
  };
  swap('<html lang="en" data-place="bc">\n<head>\n<meta charset="utf-8">', `<!-- Made from index.html by tools/build_pages.mjs. Edit that one. -->\n<html lang="en" data-place="${place}" data-region="${region}">\n<head>\n<meta charset="utf-8">\n<base href="../">`);
  swap('<title>Lemon Squeezy</title>', `<title>Lemon Squeezy ${name}</title>`);
  swap('content="Plan an easy bike ride on calm streets and trails, by', `content="Plan an easy bike ride on calm streets and trails ${where}, by`);
  return page;
}

if (import.meta.main ?? process.argv[1]?.endsWith('build_pages.mjs')) {
  const front = fs.readFileSync(new URL('index.html', root), 'utf8');
  for (const [address, area] of Object.entries(AREAS)) {
    fs.mkdirSync(new URL(`${address}/`, root), { recursive: true });
    fs.writeFileSync(new URL(`${address}/index.html`, root), areaPage(front, area));
    console.log(`${address}/index.html`);
  }
}
