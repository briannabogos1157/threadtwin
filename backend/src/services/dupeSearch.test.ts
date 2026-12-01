import assert from 'assert';
import { afterEach, describe, it } from 'node:test';
import {
  inferProductType,
  isDupeSearchUnavailable,
  normalizeSearchProduct,
  productUrlRejection,
  readDupeSearch,
  resetDupeSearches,
  retailerFromUrl,
  scoreCandidates,
  startDupeSearch,
  type DupeSearchProduct,
  type DupeSearchResult,
} from './dupeSearch';

const ORIGINAL: DupeSearchProduct = {
  name: 'Contrast Print Regular Fit T-Shirt',
  productType: 't-shirt',
  fabric: '100% Cotton',
  fabricComposition: ['cotton'],
  fit: ['regular'],
  construction: ['knit'],
  care: ['machine wash'],
  price: 69.9,
  originalPrice: null,
  description: 'Regular fit T-shirt in cotton jersey.',
  retailer: 'zara.com',
  url: 'https://www.zara.com/us/en/regular-fit-contrast-print-t-shirt-p06085008.html',
};

describe('dupe search', () => {
  it('reads the retailer from the product URL and the type from the name', () => {
    assert.equal(
      retailerFromUrl('https://www.zara.com/us/en/regular-fit-contrast-print-t-shirt-p06085008.html'),
      'zara.com'
    );
    assert.equal(inferProductType('Contrast Print Regular Fit T-Shirt'), 't-shirt');
    assert.equal(inferProductType('Off Duty T-Shirt', 'A soft tee'), 't-shirt');
    assert.equal(inferProductType('Rowan Barrel Sweater Dress Set'), 'dress');
    assert.equal(inferProductType('Ribbed Maxi Dresses'), 'dress');
  });

  it('keeps analyzed fabric, fit, price, and sale price on the search product', () => {
    const product = normalizeSearchProduct({
      product: {
        name: 'Off Duty T-Shirt',
        fabric: '100% Organic Cotton',
        fit: ['Regular'],
        construction: ['Knit'],
        price: 21.6,
        originalPrice: 36,
        onSale: true,
        description: 'Soft organic cotton tee.',
        url: 'https://www.gymshark.com/products/gymshark-off-duty-t-shirt-ss-tops-black-ss26',
      },
    });
    assert.equal(product?.fabric, '100% Organic Cotton');
    assert.deepEqual(product?.fit, ['regular']);
    assert.equal(product?.price, 21.6);
    assert.equal(product?.originalPrice, 36);
    assert.equal(product?.onSale, true);
    assert.equal(product?.retailer, 'gymshark.com');
    assert.equal(product?.productType, 't-shirt');
  });

  it('scores fabric and construction and ignores a sale price', () => {
    const shared = {
      title: 'Soft Cotton Tee',
      retailer: 'Example Retailer',
      link: 'https://shop.example-retailer.com/products/soft-cotton-tee',
      imageUrl: 'https://cdn.example-retailer.com/tee.jpg',
      fabric: '100% cotton',
      fit: ['regular'],
      construction: ['knit'],
      care: ['machine wash'],
    };
    const [sale] = scoreCandidates(ORIGINAL, [{ ...shared, price: 18, originalPrice: 40 }]);
    const [full] = scoreCandidates(ORIGINAL, [{
      ...shared,
      link: 'https://shop.example-retailer.com/products/soft-cotton-tee-full',
      price: 70,
      originalPrice: null,
    }]);

    assert.equal(sale.onSale, true);
    assert.equal(sale.price, 18);
    assert.equal(sale.originalPrice, 40);
    assert.equal(sale.match.fabric, 100);
    assert.equal(sale.match.construction, 100);
    assert.deepEqual(sale.match, full.match);
  });

  it('drops fake links and the source product', () => {
    const results = scoreCandidates(ORIGINAL, [
      {
        title: 'Ribbed Bodycon Dress',
        retailer: 'H&M',
        price: '$29.99',
        link: 'https://www.hm.com/mock-product',
        fabric: 'cotton',
      },
      {
        title: 'Same Shirt',
        link: ORIGINAL.url,
        fabric: 'cotton',
      },
      {
        title: 'Real Cotton Tee',
        link: 'https://shop.example-retailer.com/products/real-cotton-tee',
        fabric: '100% cotton',
        fit: ['regular'],
        construction: ['knit'],
        price: 25,
      },
    ]);
    assert.equal(results.length, 1);
    assert.equal(results[0].name, 'Real Cotton Tee');
    assert.equal(results[0].url, 'https://shop.example-retailer.com/products/real-cotton-tee');
  });

  it('rejects homepages, search pages, category pages, and mock links', () => {
    assert.equal(productUrlRejection('https://www.zara.com/'), 'homepage');
    assert.equal(productUrlRejection('https://www.zara.com/search?q=tee'), 'search results page');
    assert.equal(productUrlRejection('https://www.zara.com/us/en/woman-tshirts-l1245.html'), 'category page');
    assert.equal(productUrlRejection('https://shop.example-retailer.com/collections/tees'), 'category page');
    assert.equal(productUrlRejection('https://www.hm.com/mock-product'), 'mock or placeholder link');
    assert.equal(
      productUrlRejection('https://shop.example-retailer.com/products/real-cotton-tee'),
      null
    );
  });

  it('treats a missing or rejected search key as unavailable', () => {
    assert.equal(isDupeSearchUnavailable('SERPAPI_KEY is not configured'), true);
    assert.equal(isDupeSearchUnavailable('SerpApi 401: Invalid API key.'), true);
    assert.equal(isDupeSearchUnavailable('Scrape timeout'), false);
  });
});

describe('dupe search jobs', () => {
  afterEach(() => {
    resetDupeSearches();
  });

  const tee: DupeSearchResult = {
    name: 'Real Cotton Tee',
    retailer: 'Shop',
    url: 'https://www.google.com/search?ibp=oshop&prds=1',
    imageUrl: '',
    price: 25,
    originalPrice: null,
    onSale: false,
    fabric: '',
    match: { total: 0 } as DupeSearchResult['match'],
  };

  it('returns finished results from the start call', async () => {
    const job = await startDupeSearch(ORIGINAL, async () => [tee]);
    assert.equal(job.status, 'complete');
    assert.equal(job.outcome, 'results');
    assert.equal(job.results?.length, 1);
    assert.deepEqual(await readDupeSearch(job.searchId), job);
  });

  it('reports no results as a finished search, not an error', async () => {
    const job = await startDupeSearch(ORIGINAL, async () => []);
    assert.equal(job.status, 'complete');
    assert.equal(job.outcome, 'none');
    assert.deepEqual(job.results, []);
    assert.equal(job.error, undefined);
  });

  it('runs one search when Find Dupes is clicked twice at once', async () => {
    let calls = 0;
    const search = async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
      return [tee];
    };
    const [first, second] = await Promise.all([startDupeSearch(ORIGINAL, search), startDupeSearch(ORIGINAL, search)]);
    assert.equal(calls, 1);
    assert.equal(second.searchId, first.searchId);
  });

  it('reuses a recent search and searches again after 30 minutes', async () => {
    let calls = 0;
    let clock = 1_000;
    const search = async () => {
      calls += 1;
      return [tee];
    };
    const first = await startDupeSearch(ORIGINAL, search, () => clock);
    clock += 29 * 60_000;
    assert.equal((await startDupeSearch(ORIGINAL, search, () => clock)).searchId, first.searchId);
    clock += 2 * 60_000;
    assert.notEqual((await startDupeSearch(ORIGINAL, search, () => clock)).searchId, first.searchId);
    assert.equal(calls, 2);
  });

  it('passes a search failure to the caller and stores nothing', async () => {
    await assert.rejects(
      () => startDupeSearch(ORIGINAL, async () => {
        throw new Error('SerpApi 401: Invalid API key.');
      }),
      /401/
    );
    let calls = 0;
    await startDupeSearch(ORIGINAL, async () => {
      calls += 1;
      return [];
    });
    assert.equal(calls, 1);
  });

  it('returns null for a search this instance never ran', async () => {
    assert.equal(await readDupeSearch('unknown-search-id'), null);
  });
});
