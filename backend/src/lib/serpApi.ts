import { redactSecret } from './redactSecret';

export type FetchJson = (url: string) => Promise<unknown>;

const SERPAPI_ENDPOINT = 'https://serpapi.com/search.json';
const REQUEST_TIMEOUT_MS = 15_000;
/** SerpApi reports an empty result page as an error message rather than an empty list. */
const NO_RESULTS = /hasn't returned any results/i;

export function getSerpApiKey(): string | undefined {
  return process.env.SERPAPI_KEY?.trim() || undefined;
}

export function isSerpApiConfigured(): boolean {
  return Boolean(getSerpApiKey());
}

export function serpApiUrl(params: Record<string, string>, apiKey: string): string {
  const query = new URLSearchParams({ ...params, api_key: apiKey, hl: 'en', gl: 'us' });
  return `${SERPAPI_ENDPOINT}?${query.toString()}`;
}

/** GET a SerpApi search. An empty result page is {}; any other error throws with the key removed. */
export function serpApiFetcher(apiKey: string): FetchJson {
  return async (url) => {
    let response: Response;
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(redactSecret(`SerpApi request failed: ${message}`, apiKey));
    }
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    const error = typeof body.error === 'string' ? body.error.trim() : '';
    if (error && NO_RESULTS.test(error)) return {};
    if (!response.ok || error) {
      throw new Error(redactSecret(`SerpApi ${response.status}: ${error || 'request failed'}`, apiKey));
    }
    return body;
  };
}

/** Letters and digits only, so "Free People" and "freepeople.com" compare equal. */
export function squash(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function words(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/** The brand part of a host: "www.freepeople.com" → "freepeople". */
export function hostBrand(productUrl: string): string {
  try {
    const host = new URL(productUrl).hostname.replace(/^www\d*\./i, '');
    const labels = host.split('.');
    return labels.length > 1 ? labels[labels.length - 2] : labels[0];
  } catch {
    return '';
  }
}
