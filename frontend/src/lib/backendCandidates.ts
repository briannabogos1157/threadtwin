/** The backend's Vercel project name, listed under relatedProjects in frontend/vercel.json. */
const BACKEND_PROJECT = 'threadtwin-backend';

/**
 * On a Vercel preview, the backend preview built from the same git branch.
 * Vercel puts related projects' hosts in VERCEL_RELATED_PROJECTS (JSON) when
 * frontend/vercel.json lists the backend under relatedProjects. Production and
 * local runs return undefined and keep their configured URL.
 */
export function previewBackendUrl(env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (env.VERCEL_ENV !== 'preview' || !env.VERCEL_RELATED_PROJECTS) return undefined;
  let projects: unknown;
  try {
    projects = JSON.parse(env.VERCEL_RELATED_PROJECTS);
  } catch {
    return undefined;
  }
  if (!Array.isArray(projects)) return undefined;
  const backend = projects.find((item) => item?.project?.name === BACKEND_PROJECT);
  const host = backend?.preview?.customEnvironment || backend?.preview?.branch;
  return typeof host === 'string' && host ? `https://${host}` : undefined;
}

/**
 * URLs to try when proxying to the ThreadTwin API from Next.js route handlers.
 * A preview uses only its own backend preview, so a preview never tests
 * against production by accident. Otherwise: explicit env → common local ports
 * → production fallback.
 */
export function getBackendCandidateUrls(env: NodeJS.ProcessEnv = process.env): string[] {
  const preview = previewBackendUrl(env);
  if (preview) return [preview.replace(/\/$/, '')];

  const raw = [
    env.BACKEND_URL,
    env.NEXT_PUBLIC_BACKEND_URL,
    env.NEXT_PUBLIC_API_URL,
    'http://127.0.0.1:3002',
    'http://localhost:3002',
    'https://api.threadtwin.com',
  ];

  const out: string[] = [];
  const seen = new Set<string>();

  for (const r of raw) {
    if (!r?.trim()) continue;
    const u = r.trim().replace(/\/$/, '');
    if (seen.has(u)) continue;
    seen.add(u);
    out.push(u);
  }

  return out;
}

/** The first backend to call, for routes that do not try several. */
export function backendBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  return getBackendCandidateUrls(env)[0];
}

/**
 * Headers for a server-side call to the backend. Backend previews sit behind
 * Vercel Authentication; BACKEND_PROTECTION_BYPASS (the backend project's
 * "Protection Bypass for Automation" secret, set for Preview only) lets these
 * calls through. It is never sent from the browser.
 */
export function backendHeaders(
  headers: Record<string, string> = {},
  env: NodeJS.ProcessEnv = process.env
): Record<string, string> {
  const secret = env.BACKEND_PROTECTION_BYPASS?.trim();
  if (!secret || env.VERCEL_ENV !== 'preview') return headers;
  return { ...headers, 'x-vercel-protection-bypass': secret };
}
