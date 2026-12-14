import { SignJWT, jwtVerify } from 'jose';
import { createHash, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE = 'martin_os_session';
export const SESSION_SECONDS = 60 * 60 * 24 * 7;
const issuer = 'martin-os';
const audience = 'martin-os-private';

export function getOwnerId(): string {
  const id = process.env.SINGLE_USER_ID;
  if (!id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw new Error('SINGLE_USER_ID inválido.');
  }
  return id;
}

function signingKey(): Uint8Array {
  const secret = process.env.AUTH_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) throw new Error('AUTH_SECRET requiere al menos 32 bytes.');
  return new TextEncoder().encode(secret);
}

export function verifyPassword(password: unknown): boolean {
  const expected = process.env.APP_PASSWORD;
  if (!expected) throw new Error('APP_PASSWORD no configurada.');
  if (typeof password !== 'string' || password.length > 1024) return false;
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(password), digest(expected));
}

export async function createSession(): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(getOwnerId()).setIssuer(issuer).setAudience(audience)
    .setIssuedAt().setExpirationTime(`${SESSION_SECONDS}s`).sign(signingKey());
}

export async function verifySession(token?: string): Promise<{ id: string } | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, signingKey(), {
      algorithms: ['HS256'], issuer, audience, requiredClaims: ['exp', 'iat', 'sub'],
      maxTokenAge: `${SESSION_SECONDS}s`,
    });
    return payload.sub === getOwnerId() ? { id: payload.sub } : null;
  } catch { return null; }
}

export function sessionCookieOptions() {
  return { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict' as const,
    path: '/', maxAge: SESSION_SECONDS };
}
