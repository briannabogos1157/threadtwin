import { NextRequest, NextResponse } from 'next/server';

import { backendBaseUrl, backendHeaders } from '@/lib/backendCandidates';

const backendBase = backendBaseUrl();

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = await request.json();

    const response = await fetch(`${backendBase}/api/dupes/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      headers: backendHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(body),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return NextResponse.json(
        { error: typeof data?.error === 'string' ? data.error : 'Update failed' },
        { status: response.status }
      );
    }

    return NextResponse.json(data);
  } catch (error) {
    console.error('Dupe status proxy error:', error);
    return NextResponse.json({ error: 'Update failed' }, { status: 500 });
  }
}
