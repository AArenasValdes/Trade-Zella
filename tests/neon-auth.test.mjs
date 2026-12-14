import test from 'node:test';
import assert from 'node:assert/strict';
import { SignJWT } from 'jose';
import { createSession, verifySession, verifyPassword, sessionCookieOptions } from '../src/lib/auth/session.ts';

test('APP_PASSWORD rejects wrong, missing, non-string and oversized passwords', () => {
  process.env.APP_PASSWORD = 'test-password-for-unit-tests';
  assert.equal(verifyPassword(process.env.APP_PASSWORD), true);
  for (const value of ['', 'wrong', null, undefined, {}, 'a'.repeat(1025)]) assert.equal(verifyPassword(value), false);
  delete process.env.APP_PASSWORD;
  assert.throws(() => verifyPassword(''), /APP_PASSWORD/);
});

test('JWT checks signature, algorithm, expiry, issuer, audience and fixed owner', async () => {
  process.env.AUTH_SECRET = 'unit-test-secret-with-at-least-thirty-two-bytes';
  process.env.SINGLE_USER_ID = '11111111-1111-4111-8111-111111111111';
  const token = await createSession();
  assert.deepEqual(await verifySession(token), { id: process.env.SINGLE_USER_ID });
  assert.equal(await verifySession(), null);
  const [header, payload, signature] = token.split('.');
  assert.equal(await verifySession([header, payload, (signature[0] === 'a' ? 'b' : 'a') + signature.slice(1)].join('.')), null);
  const key = new TextEncoder().encode(process.env.AUTH_SECRET);
  const mint = async (options = {}) => new SignJWT({}).setProtectedHeader({ alg: options.alg ?? 'HS256' })
    .setSubject(options.sub ?? process.env.SINGLE_USER_ID).setIssuer(options.iss ?? 'martin-os')
    .setAudience(options.aud ?? 'martin-os-private').setIssuedAt().setExpirationTime(options.exp ?? '1h').sign(key);
  for (const options of [{ sub: '22222222-2222-4222-8222-222222222222' }, { iss: 'foreign' }, { aud: 'foreign' }, { exp: '0s' }, { alg: 'HS384' }]) {
    assert.equal(await verifySession(await mint(options)), null);
  }
  process.env.AUTH_SECRET = 'rotated-secret-with-at-least-thirty-two-bytes';
  assert.equal(await verifySession(token), null);
  process.env.AUTH_SECRET = 'short';
  await assert.rejects(createSession(), /AUTH_SECRET/);
});

test('session cookie is HTTP-only, strict, scoped and secure in production', () => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  assert.deepEqual(sessionCookieOptions(), { httpOnly: true, secure: true, sameSite: 'strict', path: '/', maxAge: 604800 });
  process.env.NODE_ENV = 'development';
  assert.equal(sessionCookieOptions().secure, false);
  if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous;
});
