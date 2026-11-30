/** The parts of a Puppeteer Browser that shutdown needs. */
export interface ClosableBrowser {
  pages(): Promise<{ close(): Promise<void> }[]>;
  close(): Promise<void>;
  process(): { kill(signal?: NodeJS.Signals | number): boolean } | null;
}

/**
 * Close a browser without letting shutdown hold the request. On Vercel,
 * @sparticuz/chromium can leave browser.close() pending forever, which kept a
 * blocked scrape waiting for the full scrape timeout. Pages close first; if the
 * browser has not closed in time, its process is killed.
 */
export async function closeBrowser(browser: ClosableBrowser, timeoutMs = 5_000): Promise<'closed' | 'killed'> {
  const shutdown = (async () => {
    const pages = await browser.pages().catch(() => []);
    await Promise.all(pages.map((page) => page.close().catch(() => undefined)));
    await browser.close();
  })();

  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), timeoutMs);
  });

  try {
    const result = await Promise.race([shutdown.then(() => 'closed' as const), timedOut]);
    if (result === 'closed') return 'closed';
  } catch (error) {
    console.error('Error closing browser:', error);
  } finally {
    clearTimeout(timer);
  }

  shutdown.catch(() => undefined);
  try {
    browser.process()?.kill('SIGKILL');
  } catch (error) {
    console.error('Error killing browser process:', error);
  }
  console.warn('[scraper] browser did not close in time; killed its process');
  return 'killed';
}
