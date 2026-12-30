// Searches every region's places and addresses away from the page, so typing stays smooth.
import { placeSearch, searchAll } from './places.js';

const found = new Map(), loading = new Set(); // region id -> its search
const json = (url) => fetch(url, { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error(url); return r.json(); });
const latest = {}; // for each search box

onmessage = async ({ data }) => {
  if (data.load) {
    const { id, places, businesses, addresses } = data.load;
    if (found.has(id) || loading.has(id)) return;
    loading.add(id);
    let failed;
    try {
      const [a, b, c] = await Promise.all([json(places), json(businesses).catch(() => []), json(addresses).catch(() => [])]);
      found.set(id, placeSearch([...a, ...b], c));
    } catch (error) { failed = String(error); }
    loading.delete(id);
    return postMessage({ loaded: id, failed });
  }
  // Only the last thing typed counts, so let the messages behind this one in first.
  latest[data.box] = data;
  setTimeout(() => {
    if (latest[data.box] !== data) return;
    const ids = [...found.keys()];
    const rows = searchAll([...found.values()], data.query, data.near).map((row) => ({ ...row, region: ids[row.region || 0] }));
    postMessage({ box: data.box, query: data.query, rows, loading: loading.size > 0 });
  });
};
