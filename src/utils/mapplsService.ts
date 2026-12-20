import { CONFIG } from '../config.js';
import type { Coordinates } from '../types/ride';
import {
  generateQueryVariants,
  rankLocationSuggestions,
  type LandmarkSuggestion,
} from './locationSearch';
import { calculateApproxRoadDistanceKm, calculateDistanceKm } from './rideLogic';

export type { LandmarkSuggestion };

export interface RoadDistanceResult {
  distanceKm: number;
  isApprox: boolean;
  durationMins?: number;
  source: 'mappls' | 'fallback';
}

export interface MapplsMapInstance {
  remove?: () => void;
  resize?: () => void;
  on?: (event: string, cb: (e: unknown) => void) => void;
  addListener?: (event: string, cb: (e: unknown) => void) => void;
  setCenter?: (center: [number, number] | { lat: number; lng: number }) => void;
  setZoom?: (zoom: number) => void;
  fitBounds?: (
    bounds: [[number, number], [number, number]],
    options?: Record<string, unknown>
  ) => void;
}

export interface MapplsMarkerInstance {
  remove?: () => void;
  setPosition?: (pos: { lat: number; lng: number }) => void;
  getPosition?: () => { lat: number; lng: number } | [number, number];
  addListener?: (event: string, cb: (e: unknown) => void) => void;
  on?: (event: string, cb: (e: unknown) => void) => void;
}

export interface MapplsPolylineInstance {
  remove?: () => void;
  setPath?: (path: Array<{ lat: number; lng: number }>) => void;
}

declare global {
  interface Window {
    mappls?: {
      Map: new (
        container: HTMLElement | string,
        options: Record<string, unknown>
      ) => MapplsMapInstance;
      Marker?: new (options: Record<string, unknown>) => MapplsMarkerInstance;
      Polyline?: new (options: Record<string, unknown>) => MapplsPolylineInstance;
      remove?: (opts: { map: MapplsMapInstance; layer: unknown }) => void;
      fitBounds?: (options: Record<string, unknown>) => void;
    };
  }
}

export function getMapplsApiKey(): string {
  return typeof CONFIG.MAPPLS_API_KEY === 'string' ? CONFIG.MAPPLS_API_KEY.trim() : '';
}

let mapplsSdkPromise: Promise<boolean> | null = null;

// Town-level dynamic map caches keyed by ~5 km grid cell
const townRegionHintsMap = new Map<string, string[]>();
const townPoiIndexMap = new Map<string, Map<string, LandmarkSuggestion>>();
const townPrefetchInFlight = new Map<string, Promise<void>>();
const TOWN_INDEX_STORAGE_KEY = 'desiride_town_poi_cache_v1';

function getCellKey(coords: Coordinates): string {
  return `${coords.lat.toFixed(1)},${coords.lng.toFixed(1)}`;
}

function getTownPoiBucket(cellKey: string): Map<string, LandmarkSuggestion> {
  let bucket = townPoiIndexMap.get(cellKey);
  if (!bucket) {
    bucket = new Map<string, LandmarkSuggestion>();
    // Hydrate from localStorage if matching cell
    if (typeof window !== 'undefined') {
      try {
        const raw = window.localStorage.getItem(TOWN_INDEX_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as {
            cellKey?: string;
            hints?: string[];
            items?: LandmarkSuggestion[];
          };
          if (parsed.cellKey === cellKey) {
            if (Array.isArray(parsed.hints) && !townRegionHintsMap.has(cellKey)) {
              townRegionHintsMap.set(cellKey, parsed.hints);
            }
            for (const item of parsed.items || []) {
              if (item?.id) bucket.set(item.id, item);
            }
          }
        }
      } catch {
        // Ignore storage errors
      }
    }
    townPoiIndexMap.set(cellKey, bucket);
  }
  return bucket;
}

function saveTownBucketToIndex(
  cellKey: string,
  biasCenter: Coordinates,
  items: LandmarkSuggestion[],
  hints?: string[]
): void {
  const bucket = getTownPoiBucket(cellKey);
  for (const item of items) {
    if (!item.coords) continue;
    const dist = calculateDistanceKm(biasCenter, item.coords);
    if (dist <= 50) {
      const dedupeKey = `${item.name.toLowerCase().trim()}@${item.coords.lat.toFixed(3)},${item.coords.lng.toFixed(3)}`;
      if (!bucket.has(dedupeKey)) {
        bucket.set(dedupeKey, item);
      }
    }
  }
  if (typeof window !== 'undefined' && bucket.size > 0) {
    try {
      window.localStorage.setItem(
        TOWN_INDEX_STORAGE_KEY,
        JSON.stringify({
          cellKey,
          hints: hints || townRegionHintsMap.get(cellKey) || [],
          items: Array.from(bucket.values()).slice(0, 220),
        })
      );
    } catch {
      // Ignore quota errors
    }
  }
}

/**
 * Dynamically loads the Mappls (MapmyIndia) Vector Map JS SDK once using MAPPLS_API_KEY.
 */
export function loadMapplsSdk(timeoutMs = 8000): Promise<boolean> {
  const apiKey = getMapplsApiKey();
  if (!apiKey || typeof document === 'undefined') {
    return Promise.resolve(false);
  }

  if (typeof window !== 'undefined' && window.mappls?.Map) {
    return Promise.resolve(true);
  }

  if (mapplsSdkPromise) {
    return mapplsSdkPromise;
  }

  mapplsSdkPromise = new Promise<boolean>((resolve) => {
    const scriptId = 'mappls-web-sdk-script';
    const existing = document.getElementById(scriptId) as HTMLScriptElement | null;

    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timerId);
      if (!ok) {
        mapplsSdkPromise = null;
      }
      resolve(ok);
    };

    const timerId = window.setTimeout(() => {
      finish(Boolean(window.mappls?.Map));
    }, timeoutMs);

    const onReady = () => {
      finish(Boolean(window.mappls?.Map));
    };

    if (existing) {
      existing.addEventListener('load', onReady, { once: true });
      existing.addEventListener('error', () => finish(false), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.id = scriptId;
    script.src = `https://apis.mappls.com/advancedmaps/api/${encodeURIComponent(apiKey)}/map_sdk?layer=vector&v=3.0`;
    script.async = true;
    script.onload = onReady;
    script.onerror = () => finish(false);
    document.head.appendChild(script);
  });

  return mapplsSdkPromise;
}

/**
 * Reverse geocodes a tapped map pin or GPS location into a short Indian street/locality label
 * and extracts local city/district hints for search spelling correction.
 */
export async function reverseGeocodeCoords(coords: Coordinates): Promise<string | null> {
  const apiKey = getMapplsApiKey();
  if (apiKey) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3500);

    try {
      const url = `https://apis.mappls.com/advancedmaps/v1/${encodeURIComponent(
        apiKey
      )}/rev_geocode?lat=${coords.lat.toFixed(5)}&lng=${coords.lng.toFixed(5)}`;
      const res = await fetch(url, { signal: controller.signal });
      window.clearTimeout(timer);
      if (res.ok) {
        const json = (await res.json()) as {
          results?: Array<{
            poi?: string;
            street?: string;
            subLocality?: string;
            locality?: string;
            city?: string;
            district?: string;
            village?: string;
          }>;
        };

        const first = json.results?.[0];
        if (first) {
          const hints = [first.district, first.city, first.locality, first.village]
            .map((s) => (s || '').trim())
            .filter((s) => s.length >= 3);
          if (hints.length > 0) {
            const cellKey = getCellKey(coords);
            const existing = townRegionHintsMap.get(cellKey) || [];
            townRegionHintsMap.set(cellKey, Array.from(new Set([...hints, ...existing])));
          }

          const parts = [
            first.poi,
            first.subLocality || first.street,
            first.locality || first.village || first.city,
          ]
            .map((s) => (s || '').trim())
            .filter(Boolean);

          const unique: string[] = [];
          for (const p of parts) {
            if (!unique.includes(p)) unique.push(p);
          }
          if (unique.length > 0) return unique.slice(0, 2).join(', ');
        }
      }
    } catch {
      window.clearTimeout(timer);
    }
  }

  // Fallback reverse geocode via Photon
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3500);
    const res = await fetch(
      `https://photon.komoot.io/reverse?lat=${coords.lat.toFixed(5)}&lon=${coords.lng.toFixed(5)}`,
      { signal: controller.signal }
    );
    window.clearTimeout(timer);
    if (!res.ok) return null;
    const json = (await res.json()) as {
      features?: Array<{
        properties?: {
          name?: string;
          street?: string;
          locality?: string;
          city?: string;
          county?: string;
          district?: string;
        };
      }>;
    };
    const p = json.features?.[0]?.properties;
    if (!p) return null;

    const hints = [p.county, p.city, p.district, p.locality]
      .map((s) => (s || '').trim())
      .filter((s) => s.length >= 3);
    if (hints.length > 0) {
      const cellKey = getCellKey(coords);
      const existing = townRegionHintsMap.get(cellKey) || [];
      townRegionHintsMap.set(cellKey, Array.from(new Set([...hints, ...existing])));
    }

    const parts = [p.name || p.street, p.locality || p.city || p.county]
      .map((s) => (s || '').trim())
      .filter(Boolean);
    const unique: string[] = [];
    for (const part of parts) {
      if (!unique.includes(part)) unique.push(part);
    }
    return unique.slice(0, 2).join(', ') || null;
  } catch {
    return null;
  }
}

async function resolveRegionHints(coords: Coordinates, signal?: AbortSignal): Promise<string[]> {
  const cellKey = getCellKey(coords);
  const existing = townRegionHintsMap.get(cellKey);
  if (existing && existing.length > 0) return existing;

  try {
    const res = await fetch(
      `https://photon.komoot.io/reverse?lat=${coords.lat.toFixed(4)}&lon=${coords.lng.toFixed(4)}`,
      { signal }
    );
    if (!res.ok) return [];
    const json = (await res.json()) as {
      features?: Array<{
        properties?: {
          county?: string;
          city?: string;
          district?: string;
          locality?: string;
        };
      }>;
    };
    const p = json.features?.[0]?.properties;
    if (!p) return [];
    const hints = Array.from(
      new Set(
        [p.county, p.city, p.district, p.locality]
          .map((s) => (s || '').replace(/\b(district|tehsil|block)\b/gi, '').trim())
          .filter((s) => s.length >= 3)
      )
    );
    if (hints.length > 0) {
      townRegionHintsMap.set(cellKey, hints);
    }
    return hints;
  } catch {
    return [];
  }
}

interface PhotonFeature {
  properties?: {
    osm_id?: number;
    osm_key?: string;
    osm_value?: string;
    name?: string;
    street?: string;
    locality?: string;
    district?: string;
    city?: string;
    county?: string;
    state?: string;
    postcode?: string;
    country?: string;
    countrycode?: string;
  };
  geometry?: {
    coordinates?: [number, number];
  };
}

function formatPoiTitle(rawName: string, osmKey?: string, osmValue?: string): string {
  const cleanName = rawName.trim();
  const lower = cleanName.toLowerCase();
  if (
    (osmKey === 'railway' && (osmValue === 'station' || osmValue === 'halt')) ||
    osmValue === 'Train Station'
  ) {
    if (
      !lower.includes('railway') &&
      !lower.includes('station') &&
      !lower.includes('junction') &&
      !lower.includes('halt')
    ) {
      return `${cleanName} Railway Station`;
    }
  }
  if (
    (osmKey === 'amenity' && osmValue === 'bus_station') ||
    osmValue === 'Bus Station'
  ) {
    if (!lower.includes('bus') && !lower.includes('stand')) {
      return `${cleanName} Bus Stand`;
    }
  }
  return cleanName;
}

function createTimeoutSignal(parentSignal?: AbortSignal, timeoutMs = 3500): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onParentAbort = () => controller.abort();
  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort();
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (parentSignal) {
        parentSignal.removeEventListener('abort', onParentAbort);
      }
    },
  };
}

async function queryPhoton(
  query: string,
  biasCenter: Coordinates,
  options: { useBbox?: boolean; limit?: number; signal?: AbortSignal }
): Promise<LandmarkSuggestion[]> {
  const { signal: reqSignal, cleanup } = createTimeoutSignal(options.signal, 3500);
  try {
    const params = new URLSearchParams({
      q: query,
      lat: biasCenter.lat.toFixed(5),
      lon: biasCenter.lng.toFixed(5),
      limit: String(options.limit ?? 15),
      lang: 'en',
    });

    if (options.useBbox) {
      const minLng = (biasCenter.lng - 0.55).toFixed(4);
      const minLat = (biasCenter.lat - 0.55).toFixed(4);
      const maxLng = (biasCenter.lng + 0.55).toFixed(4);
      const maxLat = (biasCenter.lat + 0.55).toFixed(4);
      params.set('bbox', `${minLng},${minLat},${maxLng},${maxLat}`);
    }

    const res = await fetch(`https://photon.komoot.io/api/?${params.toString()}`, {
      signal: reqSignal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return [];

    const json = (await res.json()) as { features?: PhotonFeature[] };
    const results: LandmarkSuggestion[] = [];

    for (const f of json.features || []) {
      const coordsArr = f.geometry?.coordinates;
      const p = f.properties;
      if (!coordsArr || coordsArr.length < 2 || !p) continue;

      const lng = Number(coordsArr[0]);
      const lat = Number(coordsArr[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

      const coords = { lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)) };
      const distKm = calculateDistanceKm(biasCenter, coords);

      if (p.countrycode && p.countrycode.toUpperCase() !== 'IN' && distKm > 35) {
        continue;
      }

      const rawBaseName = p.name || p.street || p.locality || p.city || p.county || '';
      if (!rawBaseName) continue;

      const title = formatPoiTitle(rawBaseName, p.osm_key, p.osm_value);
      const addrParts = [
        p.street && p.street !== rawBaseName ? p.street : '',
        p.locality || p.district || '',
        p.city || p.county || '',
        p.state || '',
        p.postcode || '',
      ]
        .map((s) => s.trim())
        .filter(Boolean);

      const uniqueAddr: string[] = [];
      for (const part of addrParts) {
        if (!uniqueAddr.includes(part)) uniqueAddr.push(part);
      }

      results.push({
        id: `photon-${p.osm_id || results.length}-${title}`,
        name: title,
        subtext: uniqueAddr.join(', ') || 'India',
        coords,
        category: p.osm_value || p.osm_key,
        source: 'mappls',
      });
    }

    return results;
  } catch {
    return [];
  } finally {
    cleanup();
  }
}

async function queryNominatim(
  query: string,
  biasCenter: Coordinates,
  options: { bounded?: boolean; limit?: number; signal?: AbortSignal }
): Promise<LandmarkSuggestion[]> {
  try {
    const minLng = (biasCenter.lng - 0.5).toFixed(4);
    const maxLat = (biasCenter.lat + 0.5).toFixed(4);
    const maxLng = (biasCenter.lng + 0.5).toFixed(4);
    const minLat = (biasCenter.lat - 0.5).toFixed(4);

    const params = new URLSearchParams({
      format: 'json',
      countrycodes: 'in',
      limit: String(options.limit ?? 12),
      viewbox: `${minLng},${maxLat},${maxLng},${minLat}`,
      q: query,
    });
    if (options.bounded) {
      params.set('bounded', '1');
    }

    const res = await fetch(`https://nominatim.openstreetmap.org/search?${params.toString()}`, {
      signal: options.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return [];

    const nomJson = (await res.json()) as Array<{
      place_id: number;
      display_name: string;
      name?: string;
      class?: string;
      type?: string;
      lat: string;
      lon: string;
    }>;

    return nomJson
      .map((item): LandmarkSuggestion | null => {
        const lat = Number(item.lat);
        const lng = Number(item.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
        const segments = item.display_name.split(',').map((s) => s.trim());
        const rawName = (item.name || segments[0] || query).trim();
        const name = formatPoiTitle(rawName, item.class, item.type);
        const subtext = segments.slice(1, 5).join(', ') || 'India';
        return {
          id: `osm-${item.place_id}`,
          name,
          subtext,
          coords: { lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)) },
          category: item.type || item.class,
          source: 'mappls',
        };
      })
      .filter((x): x is LandmarkSuggestion => x !== null);
  } catch {
    return [];
  }
}

interface ArcGisCandidate {
  address?: string;
  location?: { x?: number; y?: number };
  attributes?: {
    PlaceName?: string;
    Place_addr?: string;
    Type?: string;
  };
}

async function queryArcGisCandidates(
  query: string,
  biasCenter: Coordinates,
  options: { bounded?: boolean; limit?: number; magicKey?: string; signal?: AbortSignal }
): Promise<LandmarkSuggestion[]> {
  try {
    const params = new URLSearchParams({
      SingleLine: query,
      outFields: 'PlaceName,Place_addr,Type',
      maxLocations: String(options.limit ?? 15),
      f: 'json',
    });

    if (options.magicKey) {
      params.set('magicKey', options.magicKey);
    } else {
      params.set('location', `${biasCenter.lng.toFixed(5)},${biasCenter.lat.toFixed(5)}`);
      params.set('countryCode', 'IND');
      if (options.bounded) {
        const minLng = (biasCenter.lng - 0.55).toFixed(4);
        const minLat = (biasCenter.lat - 0.55).toFixed(4);
        const maxLng = (biasCenter.lng + 0.55).toFixed(4);
        const maxLat = (biasCenter.lat + 0.55).toFixed(4);
        params.set('searchExtent', `${minLng},${minLat},${maxLng},${maxLat}`);
      }
    }

    const res = await fetch(
      `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?${params.toString()}`,
      { signal: options.signal }
    );
    if (!res.ok) return [];

    const json = (await res.json()) as { candidates?: ArcGisCandidate[] };
    const results: LandmarkSuggestion[] = [];

    for (const c of json.candidates || []) {
      const lat = Number(c.location?.y);
      const lng = Number(c.location?.x);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

      const rawName = (c.attributes?.PlaceName || c.address || query).trim();
      const poiType = c.attributes?.Type;
      const title = formatPoiTitle(rawName, undefined, poiType);
      const subtext = (c.attributes?.Place_addr || c.address || 'India').trim();

      results.push({
        id: `arcgis-${lat.toFixed(4)}-${lng.toFixed(4)}-${title}`,
        name: title,
        subtext,
        coords: { lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)) },
        category: poiType,
        source: 'mappls',
      });
    }

    return results;
  } catch {
    return [];
  }
}

async function queryArcGisSuggestResolved(
  query: string,
  biasCenter: Coordinates,
  signal?: AbortSignal
): Promise<LandmarkSuggestion[]> {
  try {
    const minLng = (biasCenter.lng - 0.55).toFixed(4);
    const minLat = (biasCenter.lat - 0.55).toFixed(4);
    const maxLng = (biasCenter.lng + 0.55).toFixed(4);
    const maxLat = (biasCenter.lat + 0.55).toFixed(4);

    const params = new URLSearchParams({
      text: query,
      location: `${biasCenter.lng.toFixed(5)},${biasCenter.lat.toFixed(5)}`,
      searchExtent: `${minLng},${minLat},${maxLng},${maxLat}`,
      countryCode: 'IND',
      maxSuggestions: '8',
      f: 'json',
    });

    const res = await fetch(
      `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/suggest?${params.toString()}`,
      { signal }
    );
    if (!res.ok) return [];

    const json = (await res.json()) as {
      suggestions?: Array<{ text?: string; magicKey?: string }>;
    };

    const rawSuggestions = (json.suggestions || []).slice(0, 8);
    if (rawSuggestions.length === 0) return [];

    const resolvedBatches = await Promise.allSettled(
      rawSuggestions.map((s) =>
        s.text && s.magicKey
          ? queryArcGisCandidates(s.text, biasCenter, {
              magicKey: s.magicKey,
              limit: 1,
              signal,
            })
          : Promise.resolve([])
      )
    );

    const items: LandmarkSuggestion[] = [];
    for (const r of resolvedBatches) {
      if (r.status === 'fulfilled' && r.value.length > 0) {
        items.push(r.value[0]);
      }
    }
    return items;
  } catch {
    return [];
  }
}

async function queryMapplsAutosuggest(
  query: string,
  biasCenter: Coordinates,
  signal?: AbortSignal
): Promise<LandmarkSuggestion[]> {
  const apiKey = getMapplsApiKey();
  if (!apiKey || query.length < 2) return [];

  try {
    const url = `https://apis.mappls.com/advancedmaps/v1/${encodeURIComponent(
      apiKey
    )}/search/places/autosuggest/json?query=${encodeURIComponent(
      query
    )}&location=${biasCenter.lat.toFixed(5)},${biasCenter.lng.toFixed(5)}&region=ind`;

    const res = await fetch(url, { signal });
    if (!res.ok) return [];

    const json = (await res.json()) as {
      suggestedLocations?: Array<{
        placeName?: string;
        placeAddress?: string;
        latitude?: number | string;
        longitude?: number | string;
        eLoc?: string;
      }>;
    };

    return (json.suggestedLocations || [])
      .map((loc, idx): LandmarkSuggestion | null => {
        const lat = Number(loc.latitude);
        const lng = Number(loc.longitude);
        const hasCoords =
          Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0;
        return {
          id: loc.eLoc || `mappls-${idx}-${loc.placeName || query}`,
          name: loc.placeName || query,
          subtext: loc.placeAddress || 'Mappls place',
          coords: hasCoords
            ? { lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)) }
            : null,
          eLoc: loc.eLoc,
          source: 'mappls',
        };
      })
      .filter((x): x is LandmarkSuggestion => x !== null);
  } catch {
    return [];
  }
}

/**
 * Silently builds a local Town Map POI Index (stations, hospitals, bus stands,
 * markets, chowks, colleges, localities) around the rider's live GPS location
 * so searches return rich, local map details instantaneously.
 */
export function prefetchTownPlaces(center: Coordinates): Promise<void> {
  const cellKey = getCellKey(center);
  const existingBucket = getTownPoiBucket(cellKey);
  if (existingBucket.size >= 40) {
    return Promise.resolve();
  }
  const inFlight = townPrefetchInFlight.get(cellKey);
  if (inFlight) return inFlight;

  const task = (async () => {
    try {
      const hints = await resolveRegionHints(center);
      const district = hints[0] || '';

      // Use ArcGIS + Photon for background prefetch so Nominatim rate limits aren't hit
      const queries = [
        queryArcGisCandidates('hospital', center, { bounded: true, limit: 15 }),
        queryArcGisCandidates('railway station', center, { bounded: true, limit: 15 }),
        queryPhoton('chowk', center, { useBbox: true, limit: 12 }),
        queryPhoton('bazaar', center, { useBbox: true, limit: 12 }),
        queryPhoton('bus stand', center, { useBbox: true, limit: 10 }),
      ];

      if (district) {
        queries.push(
          queryArcGisCandidates(`${district} railway station`, center, { bounded: true, limit: 12 }),
          queryArcGisCandidates(`${district} bus stand`, center, { bounded: true, limit: 12 }),
          queryArcGisCandidates(`${district} market`, center, { bounded: true, limit: 12 })
        );
      }

      const settled = await Promise.allSettled(queries);
      const discovered: LandmarkSuggestion[] = [];
      for (const r of settled) {
        if (r.status === 'fulfilled') {
          discovered.push(...r.value);
        }
      }
      saveTownBucketToIndex(cellKey, center, discovered, hints);
    } finally {
      townPrefetchInFlight.delete(cellKey);
    }
  })();

  townPrefetchInFlight.set(cellKey, task);
  return task;
}

/**
 * Heavy-Duty Multi-Engine Fuzzy + Local-First Location Search Algorithm:
 * Combines ArcGIS World Geocoder (Suggest + FindAddressCandidates), Photon,
 * Nominatim (local viewbox), Mappls, and the local Town POI Index, automatically
 * correcting regional typos ("madubani" / "madubhai railway s" -> "Madhubani Railway Station")
 * and returning 9-10 rich local map details with exact km distances.
 */
export async function searchLandmarks(
  queryText: string,
  biasCenter: Coordinates,
  signal?: AbortSignal
): Promise<LandmarkSuggestion[]> {
  const clean = queryText.trim();
  const cellKey = getCellKey(biasCenter);

  // Kick off background town POI index if not built yet
  void prefetchTownPlaces(biasCenter);

  const regionHints = await resolveRegionHints(biasCenter, signal);
  const indexedBucket = getTownPoiBucket(cellKey);
  const indexedPois = Array.from(indexedBucket.values());

  const localPool: LandmarkSuggestion[] = CONFIG.POPULAR_LANDMARKS
    .filter((spot) => calculateDistanceKm(biasCenter, { lat: spot.lat, lng: spot.lng }) <= 40)
    .map((spot) => ({
      id: `local-${spot.name}`,
      name: spot.name,
      subtext: 'Popular town stop',
      coords: { lat: spot.lat, lng: spot.lng },
      source: 'local' as const,
    }));

  // Empty/short focus query -> return top local town places from index or quick discovery
  if (clean.length < 2) {
    if (indexedPois.length >= 8) {
      return rankLocationSuggestions([...localPool, ...indexedPois], '', biasCenter, 10, regionHints);
    }
    const [stations, hospitals, busStands] = await Promise.all([
      queryNominatim('railway station', biasCenter, { bounded: true, limit: 6, signal }),
      queryArcGisCandidates('hospital', biasCenter, { bounded: true, limit: 6, signal }),
      queryNominatim('bus stand', biasCenter, { bounded: true, limit: 4, signal }),
    ]);
    const merged = [...stations, ...hospitals, ...busStands];
    saveTownBucketToIndex(cellKey, biasCenter, merged, regionHints);
    return rankLocationSuggestions(
      [...localPool, ...indexedPois, ...merged],
      '',
      biasCenter,
      10,
      regionHints
    );
  }

  const {
    expandedQuery,
    repairedQuery,
    poiKeywordQuery,
    regionScopedQuery,
  } = generateQueryVariants(clean, regionHints);

  const primaryQuery = repairedQuery || expandedQuery || clean;
  const tokens = primaryQuery.split(' ').filter(Boolean);

  const tasks: Array<Promise<LandmarkSuggestion[]>> = [
    queryArcGisSuggestResolved(primaryQuery, biasCenter, signal),
    queryArcGisCandidates(primaryQuery, biasCenter, { bounded: true, limit: 15, signal }),
    queryPhoton(primaryQuery, biasCenter, { useBbox: true, limit: 15, signal }),
    queryPhoton(primaryQuery, biasCenter, { useBbox: false, limit: 15, signal }),
    queryNominatim(primaryQuery, biasCenter, { bounded: true, limit: 12, signal }),
    queryMapplsAutosuggest(primaryQuery, biasCenter, signal),
  ];

  // If typo-repair generated a distinct corrected query, also query original expanded query on Photon
  if (expandedQuery && expandedQuery !== primaryQuery) {
    tasks.push(
      queryPhoton(expandedQuery, biasCenter, { useBbox: true, limit: 12, signal }),
      queryArcGisSuggestResolved(expandedQuery, biasCenter, signal)
    );
  }

  // If query is generic (e.g. "chowk", "station"), run region-scoped query (e.g. "Madhubani chowk")
  if (regionScopedQuery) {
    tasks.push(
      queryArcGisSuggestResolved(regionScopedQuery, biasCenter, signal),
      queryArcGisCandidates(regionScopedQuery, biasCenter, { bounded: true, limit: 10, signal })
    );
  }

  // If multi-word query contains transit/POI keywords (e.g. "railway station"), fetch all nearby POIs
  if (poiKeywordQuery && poiKeywordQuery.length >= 3 && poiKeywordQuery !== primaryQuery) {
    tasks.push(
      queryNominatim(poiKeywordQuery, biasCenter, { bounded: true, limit: 10, signal }),
      queryArcGisCandidates(poiKeywordQuery, biasCenter, { bounded: true, limit: 10, signal }),
      queryPhoton(poiKeywordQuery, biasCenter, { useBbox: true, limit: 10, signal })
    );
  }

  // If multi-word query had a place name as first token (e.g. "madubhai"), also query first token alone
  if (tokens.length > 1 && tokens[0].length >= 4) {
    tasks.push(queryPhoton(tokens[0], biasCenter, { useBbox: true, limit: 10, signal }));
  }

  const settled = await Promise.allSettled(tasks);
  let apiItems: LandmarkSuggestion[] = [];
  for (const res of settled) {
    if (res.status === 'fulfilled' && res.value.length > 0) {
      apiItems = apiItems.concat(res.value);
    }
  }

  // Unbounded India fallback if bounded queries returned too few matches
  if (apiItems.length < 5) {
    const [fallbackArcGis, fallbackNom] = await Promise.all([
      queryArcGisCandidates(primaryQuery, biasCenter, { bounded: false, limit: 10, signal }),
      queryNominatim(primaryQuery, biasCenter, { bounded: false, limit: 10, signal }),
    ]);
    apiItems = apiItems.concat(fallbackArcGis, fallbackNom);
  }

  // Persist newly discovered local places into town POI index for instant future lookups
  saveTownBucketToIndex(cellKey, biasCenter, apiItems, regionHints);

  return rankLocationSuggestions(
    [...localPool, ...indexedPois, ...apiItems],
    clean,
    biasCenter,
    10,
    regionHints
  );
}

/**
 * Calculates road distance in km ONCE on "Check Fare / Continue".
 * Tries Mappls Distance Matrix API first (with 4.5s timeout); automatically falls back
 * to Haversine straight-line × 1.25 road factor if key is missing, rate-limited, or fails.
 */
export async function fetchRoadDistanceKm(
  pickup: Coordinates,
  drop: Coordinates
): Promise<RoadDistanceResult> {
  const fallbackKm = calculateApproxRoadDistanceKm(pickup, drop);
  const apiKey = getMapplsApiKey();

  if (!apiKey) {
    return {
      distanceKm: fallbackKm,
      isApprox: true,
      source: 'fallback',
    };
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 4500);

  try {
    const coordsPair = `${pickup.lng.toFixed(5)},${pickup.lat.toFixed(5)};${drop.lng.toFixed(5)},${drop.lat.toFixed(5)}`;
    const url = `https://apis.mappls.com/advancedmaps/v1/${encodeURIComponent(
      apiKey
    )}/distance_matrix/driving/${coordsPair}`;

    const res = await fetch(url, { signal: controller.signal });
    window.clearTimeout(timeoutId);

    if (!res.ok) {
      return { distanceKm: fallbackKm, isApprox: true, source: 'fallback' };
    }

    const data = (await res.json()) as {
      results?: {
        distances?: number[][];
        durations?: number[][];
      };
    };

    const meters = data?.results?.distances?.[0]?.[1];
    const seconds = data?.results?.durations?.[0]?.[1];

    if (typeof meters === 'number' && Number.isFinite(meters) && meters > 0) {
      const roadKm = Math.max(0.5, Math.round((meters / 1000) * 10) / 10);
      const durationMins =
        typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0
          ? Math.max(1, Math.round(seconds / 60))
          : undefined;
      return {
        distanceKm: roadKm,
        isApprox: false,
        durationMins,
        source: 'mappls',
      };
    }

    return { distanceKm: fallbackKm, isApprox: true, source: 'fallback' };
  } catch {
    window.clearTimeout(timeoutId);
    return { distanceKm: fallbackKm, isApprox: true, source: 'fallback' };
  }
}
