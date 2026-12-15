import { NextResponse, type NextRequest } from 'next/server';
import { requestSession } from '@/lib/auth/request';

export async function GET(request: NextRequest) {
  const user = await requestSession(request);
  return NextResponse.json({ user }, { status: user ? 200 : 401, headers: { 'Cache-Control': 'no-store' } });
}
