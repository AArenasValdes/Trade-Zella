import { NextResponse, type NextRequest } from 'next/server';
import { createSession, SESSION_COOKIE, sessionCookieOptions, verifyPassword } from '@/lib/auth/session';
import { isSameOrigin } from '@/lib/auth/request';
import { getDatabase } from '@/lib/db/neon';

export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > 4096) return NextResponse.json({ error: 'bad_request' }, { status: 400 });
    body = JSON.parse(text);
  } catch { return NextResponse.json({ error: 'bad_request' }, { status: 400 }); }
  try {
    // Shared, durable limit across serverless instances; never trust client-supplied IP headers.
    const sql = getDatabase();
    const attempts = await sql`insert into private.login_attempts (id, attempts, window_start)
      values (1, 1, now()) on conflict (id) do update set
      attempts = case when login_attempts.window_start < now() - interval '15 minutes' then 1 else login_attempts.attempts + 1 end,
      window_start = case when login_attempts.window_start < now() - interval '15 minutes' then now() else login_attempts.window_start end
      returning attempts`;
    if (Number(attempts[0].attempts) > 50) {
      return NextResponse.json({ error: 'rate_limited' }, { status: 429, headers: { 'Retry-After': '900' } });
    }
    if (!body || typeof body !== 'object' || !verifyPassword(Reflect.get(body, 'password'))) {
      return NextResponse.json({ error: 'invalid_credentials' }, { status: 401 });
    }
    const response = NextResponse.json({ ok: true });
    response.headers.set('Cache-Control', 'no-store');
    response.cookies.set(SESSION_COOKIE, await createSession(), sessionCookieOptions());
    return response;
  } catch {
    return NextResponse.json({ error: 'unavailable', message: 'Acceso no disponible. Revisa la configuración del servidor.' }, { status: 503 });
  }
}
