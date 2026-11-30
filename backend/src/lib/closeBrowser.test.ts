import assert from 'assert';
import { describe, it } from 'node:test';
import { closeBrowser, type ClosableBrowser } from './closeBrowser';

function fakeBrowser(opts: { closeHangs?: boolean; closeThrows?: boolean } = {}) {
  const log: string[] = [];
  const browser: ClosableBrowser = {
    pages: async () => [{ close: async () => void log.push('page.close') }],
    close: () => {
      log.push('browser.close');
      if (opts.closeThrows) return Promise.reject(new Error('Target closed'));
      return opts.closeHangs ? new Promise<void>(() => undefined) : Promise.resolve();
    },
    process: () => ({ kill: (signal) => (log.push(`kill ${signal}`), true) }),
  };
  return { browser, log };
}

describe('closeBrowser', () => {
  it('closes pages, then the browser', async () => {
    const { browser, log } = fakeBrowser();
    assert.equal(await closeBrowser(browser), 'closed');
    assert.deepEqual(log, ['page.close', 'browser.close']);
  });

  it('kills the process when close never settles', async () => {
    const { browser, log } = fakeBrowser({ closeHangs: true });
    const started = Date.now();
    assert.equal(await closeBrowser(browser, 50), 'killed');
    assert.ok(Date.now() - started < 1_000);
    assert.deepEqual(log, ['page.close', 'browser.close', 'kill SIGKILL']);
  });

  it('kills the process when close fails', async () => {
    const { browser, log } = fakeBrowser({ closeThrows: true });
    assert.equal(await closeBrowser(browser, 50), 'killed');
    assert.equal(log.at(-1), 'kill SIGKILL');
  });
});
