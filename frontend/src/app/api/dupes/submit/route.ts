import { NextRequest, NextResponse } from 'next/server';

import { backendBaseUrl, backendHeaders } from '@/lib/backendCandidates';

const backendBase = backendBaseUrl();

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const response = await fetch(`${backendBase}/api/dupes/submit`, {
      method: 'POST',
      headers: backendHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(body),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return NextResponse.json(
        { error: typeof data?.error === 'string' ? data.error : 'Submit failed' },
        { status: response.status }
      );
    }

    return NextResponse.json(data, { status: response.status });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Bad request';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
