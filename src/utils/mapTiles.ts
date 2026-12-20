const OSM_FR_SUBDOMAINS = ['a', 'b', 'c'] as const;

/**
 * Returns an ordered fallback list of public, keyless street-map tile URLs.
 * Primary: Esri World Street Map (global CDN, no API key required, no 403 block on web apps).
 * Fallbacks: OSM France HOT tiles and Esri World Topo Map.
 * Avoids tile.openstreetmap.org (403 Access blocked) and CARTO (API key watermark).
 */
export function getMapTileProviders(zoom: number, x: number, y: number): string[] {
  const numTiles = Math.pow(2, zoom);
  const wrappedX = ((x % numTiles) + numTiles) % numTiles;
  const sub = OSM_FR_SUBDOMAINS[Math.abs(wrappedX + y) % OSM_FR_SUBDOMAINS.length];

  return [
    `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${zoom}/${y}/${wrappedX}`,
    `https://${sub}.tile.openstreetmap.fr/hot/${zoom}/${wrappedX}/${y}.png`,
    `https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/${zoom}/${y}/${wrappedX}`,
  ];
}

export function getMapTileUrl(zoom: number, x: number, y: number, providerIndex: number): string | null {
  const providers = getMapTileProviders(zoom, x, y);
  if (providerIndex < 0 || providerIndex >= providers.length) return null;
  return providers[providerIndex];
}
