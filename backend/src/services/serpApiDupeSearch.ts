import similarityScorer from './similarity';
import { mentionsProductType, retailerFromUrl, type DupeSearchProduct, type DupeSearchResult } from './dupeSearch';
import {
  getSerpApiKey,
  hostBrand,
  serpApiFetcher,
  serpApiUrl,
  squash,
  words,
  type FetchJson,
} from '../lib/serpApi';

const MAX_RESULTS = 8;
/** Resale and marketplace sellers list the same item secondhand, not an alternative. */
const RESALE_SELLERS = /poshmark|ebay|depop|thredup|mercari|therealreal|vestiaire|grailed|tradesy|lyst|editorialist|endource/i;
const FIBERS = ['cashmere', 'merino', 'wool', 'alpaca', 'mohair', 'silk', 'linen', 'cotton', 'denim', 'leather', 'suede', 'viscose', 'rayon', 'modal', 'polyester', 'nylon', 'acrylic'];
/** Anything outside Latin script, such as a Japanese listing title. */
const NON_LATIN = /[^\u0000-ɏ -⁯₠-⃏]/;

function asList(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && !Array.isArray(item));
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function positiveAmount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

/** Path prefixes that are not a sub-brand. */
const NOT_SUB_BRAND = new Set(['shop', 'products', 'product', 'p', 'dp', 'pd', 'ip', 'item', 'items', 'en', 'us', 'en-us', 'women', 'womens', 'men', 'mens', 'clothing', 'new']);
/** Garment words. A listing must name one when the original product type is unknown. */
const APPAREL = /\b(tops?|tanks?|camis?|pullovers?|cardigans?|tunics?|bodysuits?|leggings|joggers?|rompers?|jumpsuits?|vests?|shirts?|t-?shirts?|tees?|henleys?|crewnecks?|sweaters?|hoodies?|sweatshirts?|dress(es)?|jeans|pants|trousers|skirts?|jackets?|coats?|blouses?|shorts)\b/i;

/**
 * The original brand: its host, its retailer name, and a sub-brand that opens
 * the URL path (freepeople.com/fpmovement/… is also "FP Movement").
 */
function brandKeys(product: DupeSearchProduct): string[] {
  const host = product.url ? hostBrand(product.url) : '';
  const retailer = squash((product.retailer || '').replace(/\.(com|co|net|org)(\.[a-z]{2})?$/i, ''));
  let subBrand = '';
  try {
    const first = product.url ? new URL(product.url).pathname.split('/').filter(Boolean)[0] || '' : '';
    if (first && !first.includes('-') && !NOT_SUB_BRAND.has(first.toLowerCase())) subBrand = first;
  } catch {
    subBrand = '';
  }
  return [...new Set([host, retailer, subBrand].map(squash).filter((key) => key.length >= 3))];
}

/**
 * Remove brand words from a name. A brand can span words ("Free People" is
 * "freepeople"), so runs of up to three words are checked.
 */
function withoutBrand(nameWords: string[], brands: string[]): string[] {
  const kept: string[] = [];
  for (let i = 0; i < nameWords.length; ) {
    const span = [3, 2, 1].find((n) => i + n <= nameWords.length && brands.includes(nameWords.slice(i, i + n).join('')));
    if (span) {
      i += span;
    } else {
      kept.push(nameWords[i]);
      i += 1;
    }
  }
  return kept;
}

function mainFiber(product: DupeSearchProduct): string {
  const fabricText = words([product.fabric || '', ...(product.fabricComposition || [])].join(' '));
  return FIBERS.find((fiber) => new RegExp(`\\b${fiber}\\b`).test(fabricText)) || '';
}

/**
 * Describe the item instead of naming it, so Google Shopping returns other
 * brands. Brand words go, and a leading style name goes when the name is long
 * enough to keep a description ("Rowan Barrel Sweater Dress Set" → "barrel
 * sweater dress set"). The main fiber and the product type are added.
 */
export function dupeQuery(product: DupeSearchProduct): string {
  let nameWords = withoutBrand(words(product.name).split(' ').filter(Boolean), brandKeys(product));
  if (nameWords.length >= 3) nameWords = nameWords.slice(1);

  const parts = [...nameWords];
  const type = product.productType ? words(product.productType) : '';
  if (type && !words(parts.join(' ')).includes(type)) parts.push(type);
  const fiber = mainFiber(product);
  if (fiber && !parts.includes(fiber)) parts.unshift(fiber);
  // Without a garment word, "restoration layer" finds concrete and dental supplies.
  if (parts.length && !type && !APPAREL.test(parts.join(' '))) parts.push('clothing');
  return parts.join(' ').trim();
}

/**
 * Turn Google Shopping listings into dupes. A listing is kept when it is
 * another brand from a store that is not a resale site, its title is readable
 * and names the same product type, and it is not a repeat. Links go to Google's
 * product page, which lists the stores that sell it.
 */
export function dupesFromShopping(original: DupeSearchProduct, response: unknown): DupeSearchResult[] {
  const record = response && typeof response === 'object' ? response as Record<string, unknown> : {};
  const brands = brandKeys(original);
  const type = original.productType || '';
  const seen = new Set<string>();
  const results: DupeSearchResult[] = [];

  for (const item of asList(record.shopping_results)) {
    const title = text(item.title);
    const seller = text(item.source);
    const link = text(item.product_link) || text(item.link);
    if (!title || !seller || !/^https:\/\//i.test(link)) continue;
    if (NON_LATIN.test(title) || title.split(/\s+/).length < 2) continue;
    if (RESALE_SELLERS.test(seller)) continue;

    const sellerKey = squash(seller);
    const titleKey = squash(title);
    if (brands.some((brand) => sellerKey.includes(brand) || brand.includes(sellerKey) || titleKey.includes(brand))) continue;
    if (type ? !mentionsProductType(title, type) : !APPAREL.test(title)) continue;

    const key = `${titleKey}|${sellerKey}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const price = positiveAmount(item.extracted_price);
    const oldPrice = positiveAmount(item.extracted_old_price);
    const onSale = price > 0 && oldPrice > price;
    const image = text(item.thumbnail);
    const match = similarityScorer.calculateSimilarity(original, {
      name: title,
      description: title,
      fabric: '',
      fit: [],
      construction: [],
      careInstructions: [],
    });

    results.push({
      name: title,
      retailer: seller || retailerFromUrl(link),
      url: link,
      imageUrl: /^https:\/\//i.test(image) ? image : '',
      price,
      originalPrice: onSale ? oldPrice : null,
      onSale,
      fabric: '',
      match,
    });
  }

  // Stable sort: equal scores keep Google's order.
  return results
    .map((result, index) => ({ result, index }))
    .sort((a, b) => b.result.match.total - a.result.match.total || a.index - b.index)
    .slice(0, MAX_RESULTS)
    .map(({ result }) => result);
}

/** One Google Shopping search for alternatives to the analyzed product. */
export async function searchDupesWithSerpApi(
  product: DupeSearchProduct,
  deps: { apiKey?: string; fetchJson?: FetchJson } = {}
): Promise<DupeSearchResult[]> {
  const apiKey = deps.apiKey ?? getSerpApiKey();
  if (!apiKey) throw new Error('SERPAPI_KEY is not configured');
  const query = dupeQuery(product);
  if (!query) return [];
  const fetchJson = deps.fetchJson ?? serpApiFetcher(apiKey);
  const response = await fetchJson(serpApiUrl({ engine: 'google_shopping', q: query }, apiKey));
  return dupesFromShopping(product, response);
}
