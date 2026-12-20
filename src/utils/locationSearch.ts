import type { Coordinates } from '../types/ride';
import { calculateDistanceKm } from './rideLogic';

export interface LandmarkSuggestion {
  id: string;
  name: string;
  subtext: string;
  coords: Coordinates | null;
  distanceKm?: number;
  eLoc?: string;
  category?: string;
  source: 'mappls' | 'local';
}

const ABBREVIATION_MAP: Record<string, string> = {
  rly: 'railway',
  rlwy: 'railway',
  stn: 'station',
  st: 'station',
  hosp: 'hospital',
  mkt: 'market',
  univ: 'university',
  clg: 'college',
  rd: 'road',
  ngar: 'nagar',
  ngr: 'nagar',
  chok: 'chowk',
  chawk: 'chowk',
  chauk: 'chowk',
  bazar: 'bazaar',
  mandir: 'temple',
  bstand: 'bus stand',
};

const POI_CATEGORY_WORDS = new Set([
  'railway',
  'station',
  'junction',
  'halt',
  'bus',
  'stand',
  'hospital',
  'clinic',
  'chowk',
  'market',
  'bazaar',
  'mandi',
  'temple',
  'mandir',
  'school',
  'college',
  'university',
  'bank',
  'park',
  'road',
  'petrol',
  'pump',
  'police',
  'post',
  'office',
]);

/**
 * Normalizes query text and expands common Indian transport abbreviations
 * (e.g. "madubhai railway s" -> "madubhai railway station").
 */
export function expandSearchQuery(rawQuery: string): string {
  const cleaned = rawQuery
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return '';

  const words = cleaned.split(' ');
  const expanded = words.map((word, index) => {
    const prev = index > 0 ? words[index - 1] : '';
    if (word === 's' && (prev === 'railway' || prev === 'rail' || prev === 'rly')) {
      return 'station';
    }
    if (word === 's' && prev === 'bus') {
      return 'stand';
    }
    if ((word === 'st' || word === 'stn') && (prev === 'railway' || prev === 'rail' || prev === 'rly')) {
      return 'station';
    }
    if (word === 'st' && prev === 'bus') {
      return 'stand';
    }
    return ABBREVIATION_MAP[word] ?? word;
  });

  return expanded.join(' ');
}

/**
 * Converts Indian/English place names into a phonetic skeleton so minor spelling
 * differences like "madubani" / "madubhai" / "madhubani" match strongly.
 */
export function toIndianPhonetic(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/bh/g, 'b')
    .replace(/dh/g, 'd')
    .replace(/gh/g, 'g')
    .replace(/jh/g, 'j')
    .replace(/kh/g, 'k')
    .replace(/ph/g, 'f')
    .replace(/sh/g, 's')
    .replace(/th/g, 't')
    .replace(/chh/g, 'ch')
    .replace(/v/g, 'w')
    .replace(/z/g, 'j')
    .replace(/q/g, 'k')
    .replace(/aw|au|ow|ou/g, 'o')
    .replace(/ee/g, 'i')
    .replace(/oo/g, 'u')
    .replace(/aa/g, 'a')
    .replace(/(.)\1+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Computes normalized Levenshtein similarity in [0, 1].
 */
export function stringSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;

  const lenA = a.length;
  const lenB = b.length;
  const prev = new Array<number>(lenB + 1);
  const curr = new Array<number>(lenB + 1);

  for (let j = 0; j <= lenB; j += 1) {
    prev[j] = j;
  }

  for (let i = 1; i <= lenA; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= lenB; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(
        curr[j - 1] + 1,
        prev[j] + 1,
        prev[j - 1] + cost
      );
    }
    for (let j = 0; j <= lenB; j += 1) {
      prev[j] = curr[j];
    }
  }

  const maxLen = Math.max(lenA, lenB);
  return maxLen === 0 ? 1 : Math.max(0, 1 - prev[lenB] / maxLen);
}

/**
 * Generates smart query variants:
 * 1. Expanded query ("madubhai railway s" -> "madubhai railway station")
 * 2. Spelling-repaired query using nearby town/district hints
 *    ("madubhai railway station" -> "madhubani railway station")
 * 3. Local district-prefixed POI query for short generic terms ("chowk" -> "Madhubani chowk")
 */
export function generateQueryVariants(
  rawQuery: string,
  localRegionHints: string[] = []
): {
  expandedQuery: string;
  repairedQuery: string;
  poiKeywordQuery: string;
  regionScopedQuery: string;
} {
  const expandedQuery = expandSearchQuery(rawQuery);
  const tokens = expandedQuery.split(' ').filter(Boolean);
  const cleanHints = localRegionHints
    .map((h) => h.trim())
    .filter((h) => h.length >= 3);

  // Repair misspelled town/district tokens against localRegionHints
  let wasRepaired = false;
  const repairedTokens = tokens.map((token) => {
    if (token.length < 4 || POI_CATEGORY_WORDS.has(token)) return token;
    const pToken = toIndianPhonetic(token);
    let bestHint: string | null = null;
    let bestSim = 0;
    for (const hint of cleanHints) {
      const hintWords = hint.toLowerCase().split(/\s+/);
      for (const hw of hintWords) {
        if (hw.length < 4) continue;
        const pHint = toIndianPhonetic(hw);
        const sim = stringSimilarity(pToken, pHint);
        if (sim >= 0.68 && sim > bestSim) {
          bestSim = sim;
          bestHint = hw;
        }
      }
    }
    if (bestHint && bestHint !== token) {
      wasRepaired = true;
      return bestHint;
    }
    return token;
  });

  const repairedQuery = wasRepaired ? repairedTokens.join(' ') : expandedQuery;

  const poiKeywords = tokens.filter((t) => POI_CATEGORY_WORDS.has(t));
  const poiKeywordQuery =
    poiKeywords.length > 0
      ? poiKeywords.join(' ')
      : tokens.length > 1
      ? tokens.slice(1).join(' ')
      : '';

  const primaryHint = cleanHints[0] || '';
  let regionScopedQuery = '';
  if (primaryHint && tokens.length >= 1) {
    const primaryLower = primaryHint.toLowerCase();
    const alreadyContainsHint = repairedQuery.includes(primaryLower);
    if (!alreadyContainsHint) {
      regionScopedQuery = `${primaryHint} ${repairedQuery}`;
    }
  }

  return {
    expandedQuery,
    repairedQuery,
    poiKeywordQuery,
    regionScopedQuery,
  };
}

function scoreTokenMatch(queryToken: string, candidateWords: string[]): number {
  const phoneticToken = toIndianPhonetic(queryToken);
  let best = 0;

  for (const word of candidateWords) {
    const phoneticWord = toIndianPhonetic(word);

    if (word === queryToken || (phoneticToken && phoneticWord === phoneticToken)) {
      best = Math.max(best, 240);
      continue;
    }

    if (
      word.startsWith(queryToken) ||
      (phoneticToken.length >= 2 && phoneticWord.startsWith(phoneticToken))
    ) {
      best = Math.max(best, 170);
      continue;
    }

    if (
      word.includes(queryToken) ||
      (phoneticToken.length >= 3 && phoneticWord.includes(phoneticToken))
    ) {
      best = Math.max(best, 130);
      continue;
    }

    if (phoneticToken.length >= 4 && phoneticWord.length >= 4) {
      const sim = stringSimilarity(phoneticToken, phoneticWord);
      if (sim >= 0.68) {
        best = Math.max(best, Math.round(sim * 190));
      }
    }
  }

  return best;
}

/**
 * Ranks, distances, deduplicates, and returns up to `limit` (default 10)
 * local-first matching locations. Filters out zero-relevance candidates when
 * a search query is present.
 */
export function rankLocationSuggestions(
  candidates: LandmarkSuggestion[],
  rawQuery: string,
  biasCenter: Coordinates,
  limit = 10,
  localRegionHints: string[] = []
): LandmarkSuggestion[] {
  const { expandedQuery, repairedQuery } = generateQueryVariants(rawQuery, localRegionHints);
  const queriesToCheck =
    repairedQuery && repairedQuery !== expandedQuery
      ? [repairedQuery, expandedQuery]
      : [expandedQuery];
  const primaryLower = (repairedQuery || expandedQuery).toLowerCase();

  const scoredList: Array<{ item: LandmarkSuggestion; score: number }> = [];

  for (const item of candidates) {
    const distKm = item.coords
      ? calculateDistanceKm(biasCenter, item.coords)
      : undefined;

    const nameLower = item.name.toLowerCase();
    const subtextLower = item.subtext.toLowerCase();
    const phoneticName = toIndianPhonetic(item.name);
    const phoneticSubtext = toIndianPhonetic(item.subtext);
    const combinedWords = `${nameLower} ${subtextLower}`
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter(Boolean);

    let bestTextScore = 0;

    if (!primaryLower) {
      bestTextScore = item.source === 'local' ? 300 : 180;
    } else {
      for (const q of queriesToCheck) {
        const lowerQ = q.toLowerCase();
        const phoneticQ = toIndianPhonetic(q);
        const qTokens = lowerQ.split(' ').filter(Boolean);
        let textScore = 0;

        if (nameLower === lowerQ) {
          textScore += 1200;
        } else if (phoneticQ && phoneticName === phoneticQ) {
          textScore += 980;
        } else if (nameLower.startsWith(lowerQ)) {
          textScore += 760;
        } else if (phoneticQ && phoneticName.startsWith(phoneticQ)) {
          textScore += 620;
        } else if (nameLower.includes(lowerQ)) {
          textScore += 490;
        } else if (phoneticQ && phoneticName.includes(phoneticQ)) {
          textScore += 380;
        } else if (
          subtextLower.includes(lowerQ) ||
          (phoneticQ && phoneticSubtext.includes(phoneticQ))
        ) {
          textScore += 240;
        }

        let tokenScoreSum = 0;
        let matchedTokenCount = 0;
        for (const token of qTokens) {
          const ts = scoreTokenMatch(token, combinedWords);
          if (ts > 0) matchedTokenCount += 1;
          tokenScoreSum += ts;
        }
        textScore += tokenScoreSum;

        if (qTokens.length > 1 && matchedTokenCount === qTokens.length) {
          textScore += 280;
        }

        bestTextScore = Math.max(bestTextScore, textScore);
      }

      // Skip totally unrelated items when user has typed a search query
      if (bestTextScore === 0) {
        continue;
      }
    }

    let score = bestTextScore;

    // Geographical proximity bonus (strongly favors local town & district results)
    if (distKm !== undefined) {
      if (distKm <= 5) score += 520;
      else if (distKm <= 15) score += 450;
      else if (distKm <= 35) score += 350;
      else if (distKm <= 65) score += 170;
      else if (distKm > 120) score -= 450;
      else score -= Math.round(distKm);
    }

    // Transit / landmark category boost
    if (
      item.category === 'railway' ||
      item.category === 'station' ||
      item.category === 'Train Station' ||
      item.category === 'bus_station' ||
      item.category === 'Hospital' ||
      nameLower.includes('railway') ||
      nameLower.includes('station') ||
      nameLower.includes('chowk') ||
      nameLower.includes('hospital')
    ) {
      score += 55;
    }

    scoredList.push({
      item: {
        ...item,
        distanceKm: distKm,
      },
      score,
    });
  }

  const hasLocalResults = scoredList.some(
    (entry) => entry.item.distanceKm !== undefined && entry.item.distanceKm <= 80
  );
  const filteredScoredList = hasLocalResults
    ? scoredList.filter(
        (entry) => entry.item.distanceKm === undefined || entry.item.distanceKm <= 80
      )
    : scoredList;

  filteredScoredList.sort((a, b) => b.score - a.score);

  // Smart deduplication:
  // 1. Merge near-identical spellings at the exact same location (<= 0.5 km & similarity >= 0.82)
  // 2. Cap identical place names (e.g. "Madhubani" city/county/ward) to at most 2 entries so
  //    diverse landmarks (Railway Station, Hospital, Bus Stand, Road) fill the 10 slots.
  const kept: LandmarkSuggestion[] = [];
  const nameCounts = new Map<string, number>();

  for (const entry of filteredScoredList) {
    const candidate = entry.item;
    const normName = candidate.name.toLowerCase().replace(/\s+/g, ' ').trim();
    const currentNameCount = nameCounts.get(normName) ?? 0;
    if (currentNameCount >= 2) {
      continue;
    }

    const isDuplicate = kept.some((existing) => {
      const existingName = existing.name.toLowerCase().replace(/\s+/g, ' ').trim();
      const sameCoords =
        existing.coords && candidate.coords
          ? calculateDistanceKm(existing.coords, candidate.coords) <= 0.5
          : false;

      if (existingName === normName) {
        if (!existing.coords || !candidate.coords) return true;
        if (sameCoords) return true;
        if (
          existing.subtext.toLowerCase() === candidate.subtext.toLowerCase() ||
          calculateDistanceKm(existing.coords, candidate.coords) <= 5
        ) {
          return true;
        }
        return false;
      }

      // Near-duplicate spelling at the exact same physical spot (e.g. "Lalit Lakshmipur" vs "Lalit Lakshmipr")
      if (sameCoords && stringSimilarity(existingName, normName) >= 0.82) {
        return true;
      }

      return false;
    });

    if (!isDuplicate) {
      kept.push(candidate);
      nameCounts.set(normName, currentNameCount + 1);
    }

    if (kept.length >= limit) break;
  }

  return kept;
}
