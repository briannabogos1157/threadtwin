import assert from 'assert';
import { describe, it } from 'node:test';
import { dupeQuery, dupesFromShopping, searchDupesWithSerpApi } from './serpApiDupeSearch';
import type { DupeSearchProduct } from './dupeSearch';

const ROWAN: DupeSearchProduct = {
  name: 'Rowan Barrel Sweater Dress Set',
  productType: 'dress',
  fabric: '',
  fabricComposition: [],
  fit: [],
  construction: [],
  care: [],
  price: 59.97,
  retailer: 'Free People',
  url: 'https://www.freepeople.com/shop/rowan-barrel-sweater-dress-set/?color=047',
};

function listing(overrides: Record<string, unknown>) {
  return {
    title: 'Oversized Knit Sweater Dress',
    source: 'Madewell',
    product_link: 'https://www.google.com/search?ibp=oshop&q=x&prds=productid:1',
    thumbnail: 'https://encrypted-tbn0.gstatic.com/shopping?q=tbn:1',
    extracted_price: 48,
    ...overrides,
  };
}

describe('dupeQuery', () => {
  it('describes the item and drops the style name', () => {
    assert.equal(dupeQuery(ROWAN), 'barrel sweater dress set');
  });

  it('drops brand words and adds the main fiber and type', () => {
    assert.equal(
      dupeQuery({ name: 'Free People Cozy Cable Cardigan', productType: '', fabric: '70% Cotton, 30% Wool', retailer: 'freepeople.com', url: ROWAN.url }),
      'wool cable cardigan'
    );
    assert.equal(dupeQuery({ name: 'Restoration Layer', productType: 't-shirt', retailer: 'Free People' }), 'restoration layer t shirt');
  });

  it('adds "clothing" when nothing in the query names a garment', () => {
    assert.equal(dupeQuery({ name: 'Restoration Layer', productType: '', retailer: 'Free People' }), 'restoration layer clothing');
  });
});

describe('dupesFromShopping', () => {
  it('keeps another brand of the same type with price, sale, image, and Google link', () => {
    const [dupe] = dupesFromShopping(ROWAN, {
      shopping_results: [listing({ extracted_price: 40, extracted_old_price: 80 })],
    });
    assert.equal(dupe.name, 'Oversized Knit Sweater Dress');
    assert.equal(dupe.retailer, 'Madewell');
    assert.equal(dupe.price, 40);
    assert.equal(dupe.originalPrice, 80);
    assert.equal(dupe.onSale, true);
    assert.match(dupe.url, /^https:\/\/www\.google\.com\//);
    assert.match(dupe.imageUrl, /^https:\/\//);
  });

  it('drops the original brand, resale sellers, other types, junk titles, and repeats', () => {
    const results = dupesFromShopping(ROWAN, {
      shopping_results: [
        listing({ title: 'Free People Rowan Barrel Sweater Dress Set', source: 'Nordstrom' }),
        listing({ title: 'Barrel Sweater Dress', source: 'Free People' }),
        listing({ title: 'Knit Midi Dress', source: 'Poshmark' }),
        listing({ title: 'Barrel Sleeve Cardigan', source: 'Madewell' }),
        listing({ title: 'Dress', source: 'yoox.com' }),
        listing({ title: 'ニット ドレス', source: 'revolve.com' }),
        listing({ title: 'Sweater Mini Dress', source: 'Abercrombie', product_link: '' }),
        listing({}),
        listing({}),
      ],
    });
    assert.deepEqual(results.map((r) => `${r.name} @ ${r.retailer}`), ['Oversized Knit Sweater Dress @ Madewell']);
  });

  it('drops a sub-brand named in the URL path and non-clothing when the type is unknown', () => {
    const layer: DupeSearchProduct = {
      name: 'Restoration Layer',
      productType: '',
      retailer: 'Free People',
      url: 'https://www.freepeople.com/fpmovement/shop/restoration-layer/',
    };
    const results = dupesFromShopping(layer, {
      shopping_results: [
        listing({ title: 'Restoration Yarn Dye Logo Layer Top by FP Movement', source: 'FP Movement' }),
        listing({ title: 'FP Movement Restoration Layer', source: 'Peak Running' }),
        listing({ title: 'Quikrete Concrete Resurfacer', source: 'Ridout Lumber' }),
        listing({ title: 'Restore Contact Layer Silver', source: 'Online Medical Supply' }),
        listing({ title: 'Oversized Mock Neck Pullover', source: 'Aerie' }),
      ],
    });
    assert.deepEqual(results.map((r) => r.name), ['Oversized Mock Neck Pullover']);
  });

  it('keeps Google order and caps the list at eight', () => {
    const results = dupesFromShopping(ROWAN, {
      shopping_results: Array.from({ length: 12 }, (_, i) => listing({ title: `Knit Sweater Dress ${i}`, source: `Store ${i}` })),
    });
    assert.equal(results.length, 8);
    assert.equal(results[0].name, 'Knit Sweater Dress 0');
  });

  it('returns nothing for an empty or malformed response', () => {
    assert.deepEqual(dupesFromShopping(ROWAN, {}), []);
    assert.deepEqual(dupesFromShopping(ROWAN, { shopping_results: 'nope' }), []);
  });
});

describe('searchDupesWithSerpApi', () => {
  it('runs one Google Shopping search with the descriptive query', async () => {
    const urls: string[] = [];
    const results = await searchDupesWithSerpApi(ROWAN, {
      apiKey: 'k',
      fetchJson: async (url) => {
        urls.push(url);
        return { shopping_results: [listing({})] };
      },
    });
    assert.equal(urls.length, 1);
    const params = new URL(urls[0]).searchParams;
    assert.equal(params.get('engine'), 'google_shopping');
    assert.equal(params.get('q'), 'barrel sweater dress set');
    assert.equal(results.length, 1);
  });

  it('throws without a key', async () => {
    const saved = process.env.SERPAPI_KEY;
    delete process.env.SERPAPI_KEY;
    try {
      await assert.rejects(() => searchDupesWithSerpApi(ROWAN), /SERPAPI_KEY/);
    } finally {
      if (saved !== undefined) process.env.SERPAPI_KEY = saved;
    }
  });
});
