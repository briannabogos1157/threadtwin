import assert from 'assert';
import { describe, it } from 'node:test';
import { resolveScrapeFailure } from './analyzeBlocked';
import type { SearchProductDetails } from './searchProductLookup';

const CANONICAL = 'https://shop.example/fashion/products/ABC12345_C888';
const BLOCKED = 'Failed to scrape product details: Product page returned HTTP 403';

const found: SearchProductDetails = {
  name: 'Wool Crew Sweater',
  price: 3200,
  originalPrice: null,
  onSale: false,
  availability: 'In stock',
  description: 'Wool sweater with a crew neck.',
  fabricComposition: [],
  construction: [],
  fit: [],
  careInstructions: [],
  images: ['https://cdn.example/sweater.jpg'],
  url: CANONICAL,
  retailer: 'Example',
  source: 'search-fallback',
};

describe('resolveScrapeFailure', () => {
  it('returns the search result when the scraper is blocked', async () => {
    let lookedUp = '';
    const outcome = await resolveScrapeFailure({
      scrapeMessage: BLOCKED,
      canonicalUrl: CANONICAL,
      lookupConfigured: true,
      lookup: async (url) => {
        lookedUp = url;
        return found;
      },
    });
    assert.equal(lookedUp, CANONICAL);
    assert.equal(outcome.ok, true);
    if (outcome.ok) assert.equal(outcome.product.source, 'search-fallback');
  });

  it('also looks up a scrape that failed for another reason', async () => {
    const outcome = await resolveScrapeFailure({
      scrapeMessage: 'Scrape timeout',
      canonicalUrl: CANONICAL,
      lookupConfigured: true,
      lookup: async () => found,
    });
    assert.equal(outcome.ok, true);
  });

  it('keeps the blocked message when the search finds nothing', async () => {
    const outcome = await resolveScrapeFailure({
      scrapeMessage: BLOCKED,
      canonicalUrl: CANONICAL,
      lookupConfigured: true,
      lookup: async () => null,
    });
    assert.equal(outcome.ok, false);
    if (!outcome.ok) {
      assert.equal(outcome.status, 502);
      assert.equal(outcome.body.details, BLOCKED);
    }
  });

  it('keeps the blocked message when the search request fails', async () => {
    const outcome = await resolveScrapeFailure({
      scrapeMessage: BLOCKED,
      canonicalUrl: CANONICAL,
      lookupConfigured: true,
      lookup: async () => {
        throw new Error('SerpApi 401: Invalid API key');
      },
    });
    assert.equal(outcome.ok, false);
    if (!outcome.ok) assert.equal(outcome.body.details, BLOCKED);
  });

  it('shows both errors for a non-block failure', async () => {
    const outcome = await resolveScrapeFailure({
      scrapeMessage: 'Scrape timeout',
      canonicalUrl: CANONICAL,
      lookupConfigured: true,
      lookup: async () => {
        throw new Error('SerpApi 500: oops');
      },
    });
    assert.equal(outcome.ok, false);
    if (!outcome.ok) assert.equal(outcome.body.details, 'Scrape timeout | Search lookup: SerpApi 500: oops');
  });

  it('does not search without a key and says how to add one', async () => {
    let calls = 0;
    const outcome = await resolveScrapeFailure({
      scrapeMessage: BLOCKED,
      canonicalUrl: CANONICAL,
      lookupConfigured: false,
      lookup: async () => {
        calls += 1;
        return found;
      },
    });
    assert.equal(calls, 0);
    assert.equal(outcome.ok, false);
    if (!outcome.ok) assert.match(String(outcome.body.hint), /SERPAPI_KEY/);
  });
});
