import { canonicalProductUrl } from '../lib/canonicalProductUrl';
import { sameExactProduct } from '../lib/exactProduct';
import { redactSecret } from '../lib/redactSecret';

/**
 * Product details read from Google's index through SerpApi when the retailer
 * will not serve the page to the scraper. Nothing is fetched from the retailer.
 */
export interface SearchProductDetails {
  name: string;
  price: number;
  originalPrice: number | null;
  onSale: boolean;
  availability: string;
  description: string;
  fabricComposition: string[];
  materialSummary?: string;
  construction: string[];
  fit: string[];
  careInstructions: string[];
  images: string[];
  url: string;
  retailer?: string;
  source: 'search-fallback';
}

export type FetchJson = (url: string) => Promise<unknown>;

const SERPAPI_ENDPOINT = 'https://serpapi.com/search.json';
const REQUEST_TIMEOUT_MS = 15_000;
const UNUSABLE_NAME = /^(product|access denied|page not found|just a moment|attention required|robot check)$/i;
/** Path segments that say where a product lives, not what it is. */
const GENERIC_SEGMENTS = new Set(['shop', 'products', 'product', 'p', 'dp', 'pd', 'ip', 'item', 'items', 'en', 'us', 'en-us']);
/** SerpApi reports an empty result page as an error message rather than an empty list. */
const NO_RESULTS = /hasn't returned any results/i;

function getApiKey(): string | undefined {
  return process.env.SERPAPI_KEY?.trim() || undefined;
}

export function isSerpApiConfigured(): boolean {
  return Boolean(getApiKey());
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function asList(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.map(asRecord).filter((item): item is Record<string, unknown> => item !== null);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function positiveAmount(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return value;
}

/** Letters and digits only, so "Free People" and "freepeople.com" compare equal. */
function squash(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function words(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/** The brand part of a host: "www.freepeople.com" → "freepeople". */
export function hostBrand(productUrl: string): string {
  const host = new URL(productUrl).hostname.replace(/^www\d*\./i, '');
  const labels = host.split('.');
  return labels.length > 1 ? labels[labels.length - 2] : labels[0];
}

/**
 * Google titles read "Product | Retailer" or "Product - Retailer". Drop the
 * retailer part when it names the requested host, and Google's "..." cut-off.
 */
export function productNameFromTitle(title: string, brand: string): { name: string; retailer?: string } {
  const trimmed = title.replace(/\s*(\.\.\.|…)$/, '').trim();
  const parts = trimmed.split(/\s+[|–—-]\s+/);
  if (parts.length > 1) {
    const last = parts[parts.length - 1];
    if (squash(last) && squash(brand) && (squash(last).includes(squash(brand)) || squash(brand).includes(squash(last)))) {
      return { name: parts.slice(0, -1).join(' - ').trim(), retailer: last.trim() };
    }
  }
  return { name: trimmed };
}

function richExtensions(result: Record<string, unknown>): { price: number | null; extensions: string[] } {
  const rich = asRecord(result.rich_snippet);
  let price: number | null = null;
  const extensions: string[] = [];
  for (const part of [asRecord(rich?.top), asRecord(rich?.bottom)]) {
    if (!part) continue;
    const detected = asRecord(part.detected_extensions);
    price ??= positiveAmount(detected?.price);
    if (Array.isArray(part.extensions)) {
      extensions.push(...part.extensions.filter((item): item is string => typeof item === 'string'));
    }
  }
  return { price, extensions };
}

function availabilityFrom(extensions: string[]): string {
  const joined = extensions.join(' ');
  if (/out of stock|sold out/i.test(joined)) return 'Out of stock';
  if (/in stock/i.test(joined)) return 'In stock';
  return '';
}

function httpsImage(value: unknown): string {
  const image = text(value);
  return /^https:\/\//i.test(image) ? image : '';
}

/**
 * Take the first organic Google result that is the requested product page:
 * same host, still a product page, same product code or path. Anything else is
 * a different item and is ignored.
 */
export function productFromOrganicResults(requestedUrl: string, response: unknown): SearchProductDetails | null {
  const canonical = canonicalProductUrl(requestedUrl);
  if (!canonical) return null;
  const brand = hostBrand(canonical);

  for (const result of asList(asRecord(response)?.organic_results)) {
    const link = text(result.link);
    if (!link || !sameExactProduct(canonical, link)) continue;

    const { name, retailer } = productNameFromTitle(text(result.title), brand);
    if (!name || UNUSABLE_NAME.test(name)) continue;

    const { price, extensions } = richExtensions(result);
    const image = httpsImage(result.thumbnail);
    return {
      name,
      price: price ?? 0,
      originalPrice: null,
      onSale: false,
      availability: availabilityFrom(extensions),
      description: text(result.snippet),
      fabricComposition: [],
      construction: [],
      fit: [],
      careInstructions: [],
      images: image ? [image] : [],
      url: canonical,
      retailer: retailer ?? (text(result.source) || undefined),
      source: 'search-fallback',
    };
  }
  return null;
}

/** Listing-title words that describe the listing, not the product. */
const LISTING_NOISE = new Set(['by', 'nwt', 'new', 'women', 'womens', 'men', 'mens', 's', 'top', 'tops']);

/**
 * A seller is the retailer when it names the host ("Free People" for
 * freepeople.com) or a sub-brand in the path ("FP Movement" for /fpmovement/).
 */
function sellerIsRetailer(seller: string, productUrl: string): boolean {
  const name = squash(seller);
  if (!name) return false;
  const brand = squash(hostBrand(productUrl));
  if (name.includes(brand) || brand.includes(name)) return true;
  return new URL(productUrl).pathname.split('/').some((part) => part && squash(part) === name);
}

/**
 * Listing titles add brand and listing words around the product name:
 * "Free People Fp Movement Women's Restoration Layer". Drop those and compare
 * what is left, so "Yarn Dye Stripe Restoration Layer" stays a different item.
 */
function listingWords(title: string, ignore: Set<string>): string {
  return words(title.replace(/['’]/g, ''))
    .split(' ')
    .filter((word) => word && !ignore.has(word) && !LISTING_NOISE.has(word))
    .join(' ');
}

/**
 * Fill a missing price or image from Google Shopping. A listing counts only
 * when the seller is the same retailer and the title is the same product name.
 */
export function withShoppingDetails(product: SearchProductDetails, response: unknown): SearchProductDetails {
  for (const item of asList(asRecord(response)?.shopping_results)) {
    const seller = text(item.source);
    if (!sellerIsRetailer(seller, product.url)) continue;

    const ignore = new Set(
      [seller, product.retailer ?? '', hostBrand(product.url)].flatMap((name) => words(name).split(' ')).filter(Boolean)
    );
    if (listingWords(text(item.title), ignore) !== listingWords(product.name, ignore)) continue;

    const price = product.price > 0 ? product.price : positiveAmount(item.extracted_price) ?? 0;
    const oldPrice = positiveAmount(item.extracted_old_price);
    const onSale = price > 0 && oldPrice != null && oldPrice > price;
    const image = product.images.length ? '' : httpsImage(item.thumbnail);
    return {
      ...product,
      price,
      originalPrice: onSale ? oldPrice : product.originalPrice,
      onSale: onSale || product.onSale,
      images: image ? [image] : product.images,
      retailer: product.retailer ?? (seller || undefined),
    };
  }
  return product;
}

/** Search terms: the page address first, then the retailer's site with the product's slug words. */
export function searchQueries(canonicalUrl: string): string[] {
  const url = new URL(canonicalUrl);
  const host = url.hostname.replace(/^www\./i, '');
  const path = url.pathname.replace(/\/+$/, '');
  const slug = path
    .split('/')
    .filter((part) => part && !GENERIC_SEGMENTS.has(part.toLowerCase()))
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    })
    .join(' ')
    .replace(/[-_]+/g, ' ')
    .trim();
  const queries = [`${host}${path}`];
  if (slug) queries.push(`site:${host} ${slug}`);
  return queries;
}

function defaultFetchJson(apiKey: string): FetchJson {
  return async (url) => {
    let response: Response;
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(redactSecret(`SerpApi request failed: ${message}`, apiKey));
    }
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    const error = text(body.error);
    if (error && NO_RESULTS.test(error)) return {};
    if (!response.ok || error) {
      throw new Error(redactSecret(`SerpApi ${response.status}: ${error || 'request failed'}`, apiKey));
    }
    return body;
  };
}

function searchUrl(params: Record<string, string>, apiKey: string): string {
  const query = new URLSearchParams({ ...params, api_key: apiKey, hl: 'en', gl: 'us' });
  return `${SERPAPI_ENDPOINT}?${query.toString()}`;
}

/**
 * Find the requested product in Google's index. Returns null when no result is
 * that exact product page. Uses at most three SerpApi searches.
 */
export async function lookupProductWithSerpApi(
  productUrl: string,
  deps: { apiKey?: string; fetchJson?: FetchJson } = {}
): Promise<SearchProductDetails | null> {
  const apiKey = deps.apiKey ?? getApiKey();
  if (!apiKey) throw new Error('SERPAPI_KEY is not configured');
  const canonical = canonicalProductUrl(productUrl);
  if (!canonical) return null;
  const fetchJson = deps.fetchJson ?? defaultFetchJson(apiKey);

  let product: SearchProductDetails | null = null;
  for (const q of searchQueries(canonical)) {
    product = productFromOrganicResults(canonical, await fetchJson(searchUrl({ engine: 'google', q, num: '10' }, apiKey)));
    if (product) break;
  }
  if (!product) return null;

  if (product.price > 0 && product.images.length) return product;
  const retailer = product.retailer ?? hostBrand(canonical);
  try {
    const shopping = await fetchJson(searchUrl({ engine: 'google_shopping', q: `${product.name} ${retailer}` }, apiKey));
    return withShoppingDetails(product, shopping);
  } catch (error) {
    // The organic result already names the product; a missing price is not a failure.
    console.warn('[analyze] SerpApi shopping lookup failed:', error instanceof Error ? error.message : String(error));
    return product;
  }
}
