import assert from 'assert';
import { describe, it } from 'node:test';
import {
  lookupProductWithSerpApi,
  productFromOrganicResults,
  productNameFromTitle,
  searchQueries,
  withShoppingDetails,
  type SearchProductDetails,
} from './searchProductLookup';

const FP = 'https://www.freepeople.com/fpmovement/shop/restoration-layer/?color=010';
const FP_CANONICAL = 'https://www.freepeople.com/fpmovement/shop/restoration-layer/?color=010';
const CODED = 'https://shop.example/fashion/products/ABC12345_C888?utm_source=ig';
const CODED_CANONICAL = 'https://shop.example/fashion/products/ABC12345_C888';

function organic(...results: Record<string, unknown>[]) {
  return { organic_results: results };
}

const fpResult = {
  position: 1,
  title: 'Restoration Layer | Free People',
  link: 'https://www.freepeople.com/fpmovement/shop/restoration-layer/',
  snippet: 'A soft, slouchy layer made for post-workout recovery.',
  thumbnail: 'https://encrypted-tbn0.gstatic.com/images?q=tbn:abc',
  rich_snippet: {
    top: { extensions: ['$98.00', 'In stock'], detected_extensions: { price: 98, currency: '$' } },
  },
};

describe('productNameFromTitle', () => {
  it('drops the retailer suffix when it names the host', () => {
    assert.deepEqual(productNameFromTitle('Restoration Layer | Free People', 'freepeople'), {
      name: 'Restoration Layer',
      retailer: 'Free People',
    });
  });

  it('keeps a dash that is part of the product name', () => {
    assert.equal(productNameFromTitle('Tee - Washed Black | Free People', 'freepeople').name, 'Tee - Washed Black');
  });

  it('keeps the whole title when the suffix is not the retailer', () => {
    assert.equal(productNameFromTitle('Restoration Layer - Black', 'freepeople').name, 'Restoration Layer - Black');
  });

  it("drops Google's cut-off marker", () => {
    assert.equal(productNameFromTitle('Very Long Restoration Layer Name ...', 'freepeople').name, 'Very Long Restoration Layer Name');
  });
});

describe('searchQueries', () => {
  it('searches the page address, then the site with the product words', () => {
    assert.deepEqual(searchQueries(FP_CANONICAL), [
      'freepeople.com/fpmovement/shop/restoration-layer',
      'site:freepeople.com fpmovement restoration layer',
    ]);
  });
});

describe('productFromOrganicResults', () => {
  it('reads name, price, stock, image, and description from the matching result', () => {
    const product = productFromOrganicResults(FP, organic(fpResult));
    assert.ok(product);
    assert.equal(product.name, 'Restoration Layer');
    assert.equal(product.retailer, 'Free People');
    assert.equal(product.price, 98);
    assert.equal(product.availability, 'In stock');
    assert.deepEqual(product.images, ['https://encrypted-tbn0.gstatic.com/images?q=tbn:abc']);
    assert.equal(product.description, 'A soft, slouchy layer made for post-workout recovery.');
    assert.equal(product.url, FP_CANONICAL);
    assert.equal(product.source, 'search-fallback');
  });

  it('skips other products and category pages and takes the exact page', () => {
    const product = productFromOrganicResults(FP, organic(
      { title: 'Hot Shot Onesie | Free People', link: 'https://www.freepeople.com/fpmovement/shop/hot-shot-onesie/' },
      { title: 'FP Movement | Free People', link: 'https://www.freepeople.com/fpmovement/' },
      fpResult,
    ));
    assert.equal(product?.name, 'Restoration Layer');
  });

  it('rejects the same slug on another site', () => {
    const product = productFromOrganicResults(FP, organic({
      ...fpResult,
      link: 'https://www.resale.example/fpmovement/shop/restoration-layer/',
    }));
    assert.equal(product, null);
  });

  it('requires the product code when the URL has one', () => {
    assert.equal(productFromOrganicResults(CODED, organic({
      title: 'Wool Sweater | Example',
      link: 'https://shop.example/fashion/products/OTHER99999',
    })), null);
    assert.equal(productFromOrganicResults(CODED, organic({
      title: 'Wool Sweater | Example',
      link: 'https://shop.example/fashion/products/ABC12345_C888?srsltid=x',
    }))?.url, CODED_CANONICAL);
  });

  it('leaves price and image empty instead of guessing', () => {
    const product = productFromOrganicResults(FP, organic({
      title: 'Restoration Layer | Free People',
      link: fpResult.link,
      thumbnail: 'data:image/jpeg;base64,abc',
    }));
    assert.equal(product?.price, 0);
    assert.deepEqual(product?.images, []);
    assert.equal(product?.availability, '');
  });

  it("uses the result's source as the retailer when the title has no suffix", () => {
    const product = productFromOrganicResults(FP, organic({ ...fpResult, title: 'Restoration Layer', source: 'Free People' }));
    assert.equal(product?.name, 'Restoration Layer');
    assert.equal(product?.retailer, 'Free People');
  });

  it('rejects a bot-check title', () => {
    assert.equal(productFromOrganicResults(FP, organic({ ...fpResult, title: 'Access Denied' })), null);
  });

  it('returns null for an empty or malformed response', () => {
    assert.equal(productFromOrganicResults(FP, {}), null);
    assert.equal(productFromOrganicResults(FP, { organic_results: 'nope' }), null);
  });
});

describe('withShoppingDetails', () => {
  const base = productFromOrganicResults(FP, organic({
    title: 'Restoration Layer | Free People',
    link: fpResult.link,
  })) as SearchProductDetails;

  it('fills price, sale price, and image from the same retailer listing', () => {
    const product = withShoppingDetails(base, {
      shopping_results: [
        { title: 'Restoration Layer', source: 'Nordstrom', extracted_price: 60, thumbnail: 'https://n.example/x.jpg' },
        { title: 'Restoration Layer', source: 'Free People', extracted_price: 78, extracted_old_price: 98, thumbnail: 'https://fp.example/x.jpg' },
      ],
    });
    assert.equal(product.price, 78);
    assert.equal(product.originalPrice, 98);
    assert.equal(product.onSale, true);
    assert.deepEqual(product.images, ['https://fp.example/x.jpg']);
  });

  it('accepts the sub-brand seller and a cluttered listing title (live Free People results)', () => {
    const product = withShoppingDetails({ ...base, price: 48, retailer: 'Free People' }, {
      shopping_results: [
        { title: "Free People Fp Movement Women's Yarn Dye Stripe Restoration Layer", source: 'FP Movement', extracted_price: 58, thumbnail: 'https://g.example/stripe.jpg' },
        { title: 'Restoration Yarn Dye Logo Layer Top by FP Movement', source: 'FP Movement', extracted_price: 58, thumbnail: 'https://g.example/logo.jpg' },
        { title: "Free People Tops Nwt Free People Fp Movement Women's Restoration Layer", source: 'FP Movement', extracted_price: 48, thumbnail: 'https://g.example/layer.jpg' },
      ],
    });
    assert.deepEqual(product.images, ['https://g.example/layer.jpg']);
    assert.equal(product.price, 48);
  });

  it('ignores the same product sold by another store', () => {
    const product = withShoppingDetails(base, {
      shopping_results: [{ title: "Free People Movement FP Movement Women's Restoration Layer", source: 'The Outside Society', extracted_price: 48, thumbnail: 'https://g.example/x.jpg' }],
    });
    assert.deepEqual(product.images, []);
    assert.equal(product.price, 0);
  });

  it('ignores a different product from the same retailer', () => {
    const product = withShoppingDetails(base, {
      shopping_results: [{ title: 'Restoration Layer Jogger', source: 'Free People', extracted_price: 68 }],
    });
    assert.equal(product.price, 0);
  });

  it('keeps a price the organic result already had', () => {
    const product = withShoppingDetails({ ...base, price: 98 }, {
      shopping_results: [{ title: 'Restoration Layer', source: 'freepeople.com', extracted_price: 50 }],
    });
    assert.equal(product.price, 98);
  });
});

describe('lookupProductWithSerpApi', () => {
  it('tries the site search when the address search misses, and skips shopping when complete', async () => {
    const calls: URLSearchParams[] = [];
    const product = await lookupProductWithSerpApi(FP, {
      apiKey: 'k',
      fetchJson: async (url) => {
        const params = new URL(url).searchParams;
        calls.push(params);
        return calls.length === 1 ? organic() : organic(fpResult);
      },
    });
    assert.equal(product?.name, 'Restoration Layer');
    assert.deepEqual(calls.map((c) => c.get('engine')), ['google', 'google']);
    assert.equal(calls[1].get('q'), 'site:freepeople.com fpmovement restoration layer');
    assert.equal(calls[0].get('api_key'), 'k');
  });

  it('asks Google Shopping only when price or image is missing', async () => {
    const engines: string[] = [];
    const product = await lookupProductWithSerpApi(FP, {
      apiKey: 'k',
      fetchJson: async (url) => {
        const params = new URL(url).searchParams;
        engines.push(params.get('engine') ?? '');
        if (params.get('engine') === 'google_shopping') {
          assert.equal(params.get('q'), 'Restoration Layer Free People');
          return { shopping_results: [{ title: 'Restoration Layer', source: 'Free People', extracted_price: 98 }] };
        }
        return organic({ title: 'Restoration Layer | Free People', link: fpResult.link });
      },
    });
    assert.deepEqual(engines, ['google', 'google_shopping']);
    assert.equal(product?.price, 98);
  });

  it('keeps the organic match when the shopping search fails', async () => {
    const product = await lookupProductWithSerpApi(FP, {
      apiKey: 'k',
      fetchJson: async (url) => {
        if (new URL(url).searchParams.get('engine') === 'google_shopping') throw new Error('SerpApi 500');
        return organic({ title: 'Restoration Layer | Free People', link: fpResult.link });
      },
    });
    assert.equal(product?.name, 'Restoration Layer');
  });

  it('returns null when neither search finds the exact page', async () => {
    let calls = 0;
    const product = await lookupProductWithSerpApi(FP, {
      apiKey: 'k',
      fetchJson: async () => {
        calls += 1;
        return organic();
      },
    });
    assert.equal(product, null);
    assert.equal(calls, 2);
  });

  it('throws without a key', async () => {
    const saved = process.env.SERPAPI_KEY;
    delete process.env.SERPAPI_KEY;
    try {
      await assert.rejects(() => lookupProductWithSerpApi(FP), /SERPAPI_KEY/);
    } finally {
      if (saved !== undefined) process.env.SERPAPI_KEY = saved;
    }
  });
});
