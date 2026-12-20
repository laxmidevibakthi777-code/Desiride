import assert from 'node:assert/strict';
import test from 'node:test';
import { getMapTileProviders, getMapTileUrl } from './mapTiles.js';

test('getMapTileProviders returns Esri World Street Map primary without blocked OSM or CARTO key watermark hosts', () => {
  const providers = getMapTileProviders(14, 11874, 6917);
  assert.equal(providers.length, 3);
  assert.equal(
    providers[0],
    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/14/6917/11874'
  );
  assert.match(providers[1], /^https:\/\/[a-c]\.tile\.openstreetmap\.fr\/hot\/14\/11874\/6917\.png$/);
  assert.equal(
    providers[2],
    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/14/6917/11874'
  );
  for (const url of providers) {
    assert.ok(!url.includes('tile.openstreetmap.org'), 'Must not hit volunteer tile.openstreetmap.org directly');
    assert.ok(!url.includes('basemaps.cartocdn.com'), 'Must not hit CARTO watermarked tile endpoint');
  }
});

test('getMapTileProviders wraps negative or overflow X tile indices and getMapTileUrl stops cleanly after last fallback', () => {
  const wrapped = getMapTileProviders(2, -1, 1);
  assert.match(wrapped[0], /\/tile\/2\/1\/3$/);
  assert.equal(getMapTileUrl(2, 3, 1, 0), wrapped[0]);
  assert.equal(getMapTileUrl(2, 3, 1, 1), wrapped[1]);
  assert.equal(getMapTileUrl(2, 3, 1, 2), wrapped[2]);
  assert.equal(getMapTileUrl(2, 3, 1, 3), null);
});
