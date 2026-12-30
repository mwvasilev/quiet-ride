import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// GitHub answers for one and the same file with different ETags, depending on the server.
test('the map file only counts as changed when its size has', async () => {
  globalThis.window = globalThis;
  globalThis.document ??= { documentElement: { dataset: {} }, baseURI: 'http://localhost/' };
  vm.runInThisContext(readFileSync(new URL('../vendor/pmtiles.js', import.meta.url), 'utf8').replace(/^"use strict";/, '') + ';globalThis.pmtiles = pmtiles;');
  const { mapFile } = await import('../js/map.js');
  let etag = '"aaa1-100"';
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response(new Uint8Array(4), { status: 206, headers: { etag, 'content-length': '4' } });
  try {
    const { source } = mapFile('http://localhost/data/map.pmtiles');
    const first = await source.getBytes(0, 4);
    etag = '"aaa5-100"';
    assert.equal((await source.getBytes(4, 4, undefined, first.etag)).etag, first.etag);
    etag = '"bbb1-200"';
    await assert.rejects(source.getBytes(4, 4, undefined, first.etag), globalThis.pmtiles.EtagMismatch);
  } finally { globalThis.fetch = real; }
});
