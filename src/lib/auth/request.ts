import 'server-only';
import type { NextRequest } from 'next/server';
import { SESSION_COOKIE, verifySession } from './session';

export function requestSession(request: NextRequest) {
  return verifySession(request.cookies.get(SESSION_COOKIE)?.value);
}

export function isSameOrigin(request: NextRequest): boolean {
  const origin = request.headers.get('origin');
  return !origin || origin === request.nextUrl.origin;
}
