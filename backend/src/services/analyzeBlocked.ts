import type { SearchProductDetails } from './searchProductLookup';
import { isRetailerBlock } from '../lib/retailerBlock';

export type AnalyzeFailure = {
  ok: false;
  status: number;
  body: Record<string, unknown>;
};

export type AnalyzeSuccess = {
  ok: true;
  product: SearchProductDetails;
};

/**
 * Scrape already failed. Look the exact product up in the search index. When
 * that finds nothing, the response keeps the scraper's message so the page can
 * still tell a retailer block from other failures.
 */
export async function resolveScrapeFailure(args: {
  scrapeMessage: string;
  canonicalUrl: string;
  lookupConfigured: boolean;
  lookup: (url: string) => Promise<SearchProductDetails | null>;
}): Promise<AnalyzeFailure | AnalyzeSuccess> {
  const failure = (extra: Record<string, unknown> = {}): AnalyzeFailure => ({
    ok: false,
    status: 502,
    body: { error: 'Failed to analyze product', details: args.scrapeMessage, ...extra },
  });

  if (!args.lookupConfigured) {
    return failure({ hint: 'Add SERPAPI_KEY to backend/.env to look up products when a retailer blocks scraping.' });
  }

  try {
    const product = await args.lookup(args.canonicalUrl);
    if (product?.name) return { ok: true, product };
    return failure();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('[analyze] search lookup failed:', message);
    // A block keeps its own message; other failures show both.
    return isRetailerBlock(args.scrapeMessage)
      ? failure()
      : failure({ details: `${args.scrapeMessage} | Search lookup: ${message}` });
  }
}
