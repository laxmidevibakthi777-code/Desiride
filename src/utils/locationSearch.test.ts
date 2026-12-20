import test from 'node:test';
import assert from 'node:assert/strict';
import {
  expandSearchQuery,
  generateQueryVariants,
  rankLocationSuggestions,
  toIndianPhonetic,
  type LandmarkSuggestion,
} from './locationSearch';

test('expandSearchQuery expands Indian transit abbreviations', () => {
  assert.equal(expandSearchQuery('madubhai railway s'), 'madubhai railway station');
  assert.equal(expandSearchQuery('rly stn'), 'railway station');
  assert.equal(expandSearchQuery('bus st'), 'bus stand');
  assert.equal(expandSearchQuery('Madubani hosp'), 'madubani hospital');
});

test('toIndianPhonetic normalizes aspirated letters and double vowels', () => {
  assert.equal(toIndianPhonetic('Madubani'), toIndianPhonetic('Madhubani'));
  assert.equal(toIndianPhonetic('Chawk'), toIndianPhonetic('Chowk'));
});

test('generateQueryVariants repairs regional typos using local district hints', () => {
  const variants = generateQueryVariants('madubhai railway s', ['Madhubani', 'Bihar']);
  assert.equal(variants.expandedQuery, 'madubhai railway station');
  assert.equal(variants.repairedQuery, 'madhubani railway station');
  assert.equal(variants.poiKeywordQuery, 'railway station');

  const chowkVariants = generateQueryVariants('chowk', ['Madhubani']);
  assert.equal(chowkVariants.regionScopedQuery, 'Madhubani chowk');
});

test('rankLocationSuggestions matches typos like madubhai railway s and returns up to 10 nearby results with distances', () => {
  const pickup = { lat: 26.382, lng: 86.051 }; // Fatehpur / Pandaul / Madhubani area

  const candidates: LandmarkSuggestion[] = [
    {
      id: '1',
      name: 'Madhubani Railway Station',
      subtext: 'Station Road Ward No.6 Madhubani Bihar India',
      coords: { lat: 26.3489, lng: 86.0770 },
      category: 'station',
      source: 'mappls',
    },
    {
      id: '2',
      name: 'Pandaul Railway Station',
      subtext: 'Pandaul Madhubani Bihar India',
      coords: { lat: 26.3510, lng: 86.0680 },
      category: 'station',
      source: 'mappls',
    },
    {
      id: '3',
      name: 'Lucknow Charbagh Railway Station',
      subtext: 'Lucknow Uttar Pradesh India',
      coords: { lat: 26.8317, lng: 80.9191 },
      category: 'station',
      source: 'mappls',
    },
    {
      id: '4',
      name: 'Tamuria Railway Station',
      subtext: 'Tamuria Madhubani Bihar India',
      coords: { lat: 26.3200, lng: 86.2800 },
      category: 'station',
      source: 'mappls',
    },
    {
      id: '5',
      name: 'Rajnagar Railway Station',
      subtext: 'Rajnagar Madhubani Bihar India',
      coords: { lat: 26.3950, lng: 86.1650 },
      category: 'station',
      source: 'mappls',
    },
    {
      id: '6',
      name: 'Sakri Junction Railway Station',
      subtext: 'Sakri Madhubani Bihar India',
      coords: { lat: 26.2120, lng: 86.0790 },
      category: 'station',
      source: 'mappls',
    },
    {
      id: '7',
      name: 'Jaynagar Railway Station',
      subtext: 'Jaynagar Madhubani Bihar India',
      coords: { lat: 26.5900, lng: 86.1350 },
      category: 'station',
      source: 'mappls',
    },
    {
      id: '8',
      name: 'Laukaha Bazar Railway Station',
      subtext: 'Laukaha Madhubani Bihar India',
      coords: { lat: 26.5430, lng: 86.4620 },
      category: 'station',
      source: 'mappls',
    },
    {
      id: '9',
      name: 'Jhanjharpur Railway Station',
      subtext: 'Jhanjharpur Madhubani Bihar India',
      coords: { lat: 26.2610, lng: 86.2780 },
      category: 'station',
      source: 'mappls',
    },
    {
      id: '10',
      name: 'Madhubani',
      subtext: 'Lakshmi Nagar Colony Madhubani Bihar India',
      coords: { lat: 26.3520, lng: 86.0720 },
      category: 'city',
      source: 'mappls',
    },
    {
      id: '11',
      name: 'Railway Station Road',
      subtext: 'Madhubani Bihar 847211 India',
      coords: { lat: 26.3490, lng: 86.0766 },
      category: 'street',
      source: 'mappls',
    },
    {
      id: '12',
      name: 'Unrelated Bakery',
      subtext: 'Some random street',
      coords: { lat: 26.3820, lng: 86.0510 },
      category: 'shop',
      source: 'local',
    },
  ];

  const results = rankLocationSuggestions(candidates, 'madubhai railway s', pickup, 10, ['Madhubani']);

  assert.equal(results.length, 10);
  assert.equal(results[0].name, 'Madhubani Railway Station');
  assert.ok(typeof results[0].distanceKm === 'number' && results[0].distanceKm < 15);
  // Zero-relevance local candidate must NOT appear when searching something else
  assert.equal(results.some((r) => r.name === 'Unrelated Bakery'), false);
  // Distant Lucknow station should not rank ahead of local Madhubani district stations
  const lucknowIdx = results.findIndex((r) => r.name.includes('Lucknow'));
  assert.ok(lucknowIdx === -1 || lucknowIdx >= 8);
});
