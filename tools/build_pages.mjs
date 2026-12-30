// Write toronto/index.html from index.html, so that there is only one page to edit. Run it after changing index.html.
// usage: node tools/build_pages.mjs
import fs from 'node:fs';

const root = new URL('../', import.meta.url);
/** The front page turned into Toronto's: the same page, with the other map and its own words about where it works. */
export function toronto(page) {
  const swap = (from, to) => {
    if (page.split(from).length !== 2) throw new Error(`Expected once in index.html: ${from}`);
    page = page.replace(from, () => to);
  };
  swap('<html lang="en" data-place="bc">\n<head>\n<meta charset="utf-8">', '<!-- Made from index.html by tools/build_pages.mjs. Edit that one. -->\n<html lang="en" data-place="toronto">\n<head>\n<meta charset="utf-8">\n<base href="../">');
  swap('<title>Lemon Squeezy</title>', '<title>Lemon Squeezy Toronto</title>');
  swap('content="Plan an easy bike ride on calm streets and trails, by', 'content="Plan an easy bike ride on calm streets and trails around Toronto, by');
  swap('Quiet bike rides from Victoria to Nanaimo, in Vancouver and on the Gulf Islands', 'Quiet bike rides in Toronto, across the GTA and in Hamilton');
  swap('In Toronto or Hamilton? <a href="toronto/">Open the Toronto map</a>', 'In BC? <a href="./">Open the BC map</a>');
  return page;
}

if (import.meta.main ?? process.argv[1]?.endsWith('build_pages.mjs')) {
  fs.mkdirSync(new URL('toronto/', root), { recursive: true });
  fs.writeFileSync(new URL('toronto/index.html', root), toronto(fs.readFileSync(new URL('index.html', root), 'utf8')));
  console.log('toronto/index.html');
}
