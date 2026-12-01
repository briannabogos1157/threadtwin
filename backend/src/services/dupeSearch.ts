import { dedupeInFlight } from '../lib/dedupeInFlight';
import similarityScorer, { type MatchBreakdown } from './similarity';
import { randomUUID } from 'crypto';

export interface DupeSearchProduct {
  name: string;
  productType?: string;
  fabric?: string;
  fabricComposition?: string[];
  fit?: string[];
  construction?: string[];
  care?: string[];
  price?: number;
  originalPrice?: number | null;
  onSale?: boolean;
  description?: string;
  retailer?: string;
  url?: string;
}

export interface DupeSearchResult {
  name: string;
  retailer: string;
  url: string;
  imageUrl: string;
  price: number;
  originalPrice: number | null;
  onSale: boolean;
  fabric: string;
  match: MatchBreakdown;
}

/** First match wins, so a "sweater dress" or "t-shirt dress" is a dress. */
const PRODUCT_TYPES: Array<[RegExp, string]> = [
  [/\bdress(es)?\b/i, 'dress'],
  [/\bt-?shirts?\b|\btees?\b/i, 't-shirt'],
  [/\bhoodies?\b/i, 'hoodie'],
  [/\bsweatshirts?\b/i, 'sweatshirt'],
  [/\bsweaters?\b|\bjumpers?\b/i, 'sweater'],
  [/\bjeans\b/i, 'jeans'],
  [/\btrousers?\b|\bpants\b/i, 'trousers'],
  [/\bskirts?\b/i, 'skirt'],
  [/\bjackets?\b/i, 'jacket'],
  [/\bcoats?\b/i, 'coat'],
  [/\bblouses?\b/i, 'blouse'],
  [/\bshorts\b/i, 'shorts'],
  [/\bsneakers?\b|\bshoes?\b/i, 'shoes'],
];

export function retailerFromUrl(pageUrl: string): string {
  try {
    return new URL(pageUrl).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function inferProductType(name: string, description = ''): string {
  const text = `${name} ${description}`;
  for (const [pattern, label] of PRODUCT_TYPES) {
    if (pattern.test(text)) return label;
  }
  return '';
}

/** True when the text names this product type anywhere, e.g. "Knit Sweater Dress" names a dress. */
export function mentionsProductType(text: string, type: string): boolean {
  const entry = PRODUCT_TYPES.find(([, label]) => label === type);
  return entry ? entry[0].test(text) : words(text).includes(type.toLowerCase());
}

function words(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function parseMoney(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const match = String(value ?? '').replace(/,/g, '').match(/(\d+(?:\.\d+)?)/);
  return match ? Number(match[1]) : 0;
}

function asStringList(value: unknown): string[] {
  if (typeof value === 'string' && value.trim()) return [value.trim().toLowerCase()];
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item).trim().toLowerCase()).filter(Boolean);
}

function isDisplayableImageUrl(link: string): boolean {
  try {
    const url = new URL(link);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
    if (!url.hostname.includes('.')) return false;
    if (/mock-product|example\.com|placeholder|localhost/i.test(`${url.hostname}${url.pathname}`)) return false;
    return true;
  } catch {
    return false;
  }
}

export function productUrlRejection(link: string): string | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return 'invalid URL';
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'unsupported protocol';
  if (!url.hostname.includes('.')) return 'not a retailer host';
  const hostPath = `${url.hostname}${url.pathname}${url.search}`;
  if (/mock-product|example\.com|placeholder|localhost/i.test(hostPath)) return 'mock or placeholder link';
  const path = url.pathname.replace(/\/+$/, '') || '/';
  if (path === '/' || /^\/(index|home)(\.html)?$/i.test(path)) return 'homepage';
  if (/\/search(-results)?(\/|$)/i.test(path) || /[?&](q|query|search)=/i.test(url.search)) {
    return 'search results page';
  }
  const productPage = /\/(products?|p|dp|ip|pd|item|items)\//i.test(path)
    || /-p\d+\.html$/i.test(path)
    || /\/productpage\./i.test(path);
  if (/-l\d+\.html$/i.test(path)) return 'category page';
  if (/\/(category|categories|catalog|browse)(\/|$)/i.test(path) && !productPage) return 'category page';
  if (/\/collections\/[^/]+$/i.test(path) && !productPage) return 'category page';
  if (!productPage && path.split('/').filter(Boolean).length < 2) return 'not a direct product page';
  return null;
}

export function normalizeSearchProduct(body: unknown): DupeSearchProduct | null {
  const record = body && typeof body === 'object' ? body as Record<string, unknown> : {};
  const source = record.product && typeof record.product === 'object'
    ? record.product as Record<string, unknown>
    : record;
  const name = String(source.name ?? source.luxuryItem ?? source.originalProduct ?? '').trim();
  if (!name) return null;

  const url = String(source.url ?? '').trim();
  const description = String(source.description ?? '').trim();
  const price = parseMoney(source.price);
  const originalPrice = parseMoney(source.originalPrice);
  const fabric = String(source.fabric ?? source.materialSummary ?? '').trim();

  return {
    name,
    productType: String(source.productType ?? '').trim() || inferProductType(name, description),
    fabric,
    fabricComposition: asStringList(source.fabricComposition),
    fit: asStringList(source.fit),
    construction: asStringList(source.construction),
    care: asStringList(source.care ?? source.careInstructions),
    price,
    originalPrice: originalPrice > price ? originalPrice : null,
    onSale: source.onSale === true && originalPrice > price,
    description,
    retailer: String(source.retailer ?? '').trim() || retailerFromUrl(url),
    url,
  };
}

function candidateProfile(item: Record<string, unknown>): DupeSearchProduct {
  return {
    name: String(item.title ?? item.name ?? ''),
    fabric: String(item.fabric ?? item.material ?? ''),
    description: [
      item.fabric,
      item.construction,
      item.fit,
      item.care,
      item.description,
    ].filter((part) => typeof part === 'string').join(' '),
    fit: asStringList(item.fit),
    construction: asStringList(item.construction),
    care: asStringList(item.care),
  };
}

export function scoreCandidates(
  original: DupeSearchProduct,
  candidates: unknown
): DupeSearchResult[] {
  const list = Array.isArray(candidates)
    ? candidates
    : candidates && typeof candidates === 'object' && 'products' in candidates
      ? (candidates as { products: unknown }).products
      : candidates && typeof candidates === 'object' && 'dupes' in candidates
        ? (candidates as { dupes: unknown }).dupes
        : [];
  if (!Array.isArray(list)) return [];

  const sourceUrl = original.url ? safeHref(original.url) : '';
  const seen = new Set<string>();
  const results: DupeSearchResult[] = [];

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const url = String(record.link ?? record.url ?? record.productUrl ?? '').trim();
    if (productUrlRejection(url)) continue;
    const href = safeHref(url);
    if (!href || href === sourceUrl || seen.has(href)) continue;
    seen.add(href);

    const price = parseMoney(record.price ?? record.currentPrice);
    const originalPrice = parseMoney(record.originalPrice ?? record.compareAtPrice);
    const onSale = originalPrice > price && price > 0;
    const candidate = candidateProfile(record);
    const match = similarityScorer.calculateSimilarity(original, {
      ...candidate,
      careInstructions: candidate.care,
    });
    const image = String(record.imageUrl ?? record.image ?? '').trim();

    results.push({
      name: String(record.title ?? record.name ?? '').trim() || 'Product',
      retailer: String(record.retailer ?? record.store ?? '').trim() || retailerFromUrl(href),
      url: href,
      imageUrl: isDisplayableImageUrl(image) ? image : '',
      price,
      originalPrice: onSale ? originalPrice : null,
      onSale,
      fabric: String(record.fabric ?? record.material ?? '').trim(),
      match,
    });
  }

  return results.sort((a, b) => b.match.total - a.match.total);
}

function safeHref(value: string): string {
  try {
    const url = new URL(value);
    if (url.protocol === 'http:') url.protocol = 'https:';
    return url.href;
  } catch {
    return '';
  }
}

export function isDupeSearchUnavailable(message: string): boolean {
  return /not configured|401|invalid api key|temporarily unavailable/i.test(message);
}

export type DupeSearchOutcome = 'results' | 'none';

export interface DupeSearchJobView {
  searchId: string;
  status: 'searching' | 'complete' | 'unavailable';
  outcome?: DupeSearchOutcome;
  createdAt: number;
  results?: DupeSearchResult[];
  error?: string;
}

interface StoredDupeSearch {
  id: string;
  productKey: string;
  status: 'complete';
  outcome: DupeSearchOutcome;
  createdAt: number;
  results: DupeSearchResult[];
}

/** A finished search is reused for this long, so a second click does not spend another search. */
const REUSE_MS = 30 * 60_000;
const MAX_STORED = 500;

const jobs = new Map<string, StoredDupeSearch>();
const latestByProduct = new Map<string, string>();
const creating = new Map<string, Promise<DupeSearchJobView>>();

export function productSearchKey(product: DupeSearchProduct): string {
  const url = (product.url || '').trim().toLowerCase().replace(/\/$/, '');
  return url || product.name.trim().toLowerCase();
}

export function resetDupeSearches(): void {
  jobs.clear();
  latestByProduct.clear();
  creating.clear();
}

function viewOf(job: StoredDupeSearch): DupeSearchJobView {
  return {
    searchId: job.id,
    status: job.status,
    outcome: job.outcome,
    createdAt: job.createdAt,
    results: job.results,
  };
}

function remember(job: StoredDupeSearch): void {
  if (jobs.size >= MAX_STORED) {
    const oldest = jobs.keys().next().value;
    if (oldest) jobs.delete(oldest);
  }
  jobs.set(job.id, job);
  latestByProduct.set(job.productKey, job.id);
}

/**
 * Run the search now and return the finished job. The response carries the
 * results, so the page does not need to come back for them; on Vercel a later
 * request can reach an instance that never saw this search.
 */
export async function startDupeSearch(
  product: DupeSearchProduct,
  search: (product: DupeSearchProduct) => Promise<DupeSearchResult[]>,
  now: () => number = Date.now
): Promise<DupeSearchJobView> {
  const productKey = productSearchKey(product);
  const recentId = latestByProduct.get(productKey);
  const recent = recentId ? jobs.get(recentId) : undefined;
  if (recent && now() - recent.createdAt < REUSE_MS) return viewOf(recent);

  return dedupeInFlight(creating, productKey, async () => {
    const results = await search(product);
    const job: StoredDupeSearch = {
      id: randomUUID(),
      productKey,
      status: 'complete',
      outcome: results.length ? 'results' : 'none',
      createdAt: now(),
      results,
    };
    remember(job);
    console.log('Dupe search:', job.id, job.outcome, 'shown', results.length);
    return viewOf(job);
  });
}

/** A search this instance ran. Searches finish when started, so this only re-reads one. */
export async function readDupeSearch(searchId: string): Promise<DupeSearchJobView | null> {
  const job = jobs.get(searchId);
  return job ? viewOf(job) : null;
}
