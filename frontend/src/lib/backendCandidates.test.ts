import assert from 'assert';
import { describe, it } from 'node:test';
import { backendBaseUrl, backendHeaders, getBackendCandidateUrls, previewBackendUrl } from './backendCandidates';

const RELATED = JSON.stringify([
  {
    project: { id: 'prj_Zf0L8n7cRxrF2dblqpYVt4BxvZKc', name: 'threadtwin-backend' },
    production: { url: 'threadtwin-backend.vercel.app', alias: 'api.threadtwin.com' },
    preview: { branch: 'threadtwin-backend-git-my-branch-team.vercel.app' },
  },
]);

const PREVIEW = {
  VERCEL_ENV: 'preview',
  VERCEL_RELATED_PROJECTS: RELATED,
  NEXT_PUBLIC_BACKEND_URL: 'https://api.threadtwin.com',
} as unknown as NodeJS.ProcessEnv;

describe('backend URL', () => {
  it('uses only the same-branch backend preview on a preview deploy', () => {
    assert.equal(previewBackendUrl(PREVIEW), 'https://threadtwin-backend-git-my-branch-team.vercel.app');
    assert.deepEqual(getBackendCandidateUrls(PREVIEW), ['https://threadtwin-backend-git-my-branch-team.vercel.app']);
  });

  it('keeps the configured production backend in production', () => {
    const env = { ...PREVIEW, VERCEL_ENV: 'production' } as unknown as NodeJS.ProcessEnv;
    assert.equal(previewBackendUrl(env), undefined);
    assert.equal(backendBaseUrl(env), 'https://api.threadtwin.com');
  });

  it('falls back to the configured URLs when the preview has no related backend', () => {
    for (const related of [undefined, 'not json', '[]', JSON.stringify([{ project: { name: 'other' }, preview: { branch: 'x.vercel.app' } }])]) {
      const env = { ...PREVIEW, VERCEL_RELATED_PROJECTS: related } as unknown as NodeJS.ProcessEnv;
      assert.equal(backendBaseUrl(env), 'https://api.threadtwin.com');
    }
  });

  it('keeps local development on the local backend order', () => {
    const env = { BACKEND_URL: 'http://localhost:3002/' } as unknown as NodeJS.ProcessEnv;
    assert.equal(backendBaseUrl(env), 'http://localhost:3002');
  });
});

describe('backendHeaders', () => {
  it('adds the protection bypass secret on a preview', () => {
    const env = { ...PREVIEW, BACKEND_PROTECTION_BYPASS: ' s3cret ' } as unknown as NodeJS.ProcessEnv;
    assert.deepEqual(backendHeaders({ Accept: 'application/json' }, env), {
      Accept: 'application/json',
      'x-vercel-protection-bypass': 's3cret',
    });
  });

  it('never sends the secret outside a preview or when it is unset', () => {
    const prod = { VERCEL_ENV: 'production', BACKEND_PROTECTION_BYPASS: 's3cret' } as unknown as NodeJS.ProcessEnv;
    assert.deepEqual(backendHeaders({}, prod), {});
    assert.deepEqual(backendHeaders({ A: 'b' }, PREVIEW), { A: 'b' });
  });
});
