import assert from 'node:assert/strict';

const base = process.env.SMOKE_BASE_URL ?? 'http://localhost:3107';
const request = (path, options = {}) => fetch(base + path, { redirect: 'manual', ...options });
const post = (password) => request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ password }) });
for (const path of ['/api/trades', '/api/accounts', '/api/notes', '/api/rules', '/api/playbooks', '/api/auth/session', '/api/ai-analyst/budget', '/api/private.png']) {
  assert.equal((await request(path)).status, 401, path);
}
assert.equal((await request('/')).status, 307);
assert.equal((await request('/system-preview')).status, 307);
assert.equal((await request('/login')).status, 200);
assert.equal((await post('wrong-password-smoke')).status, 401);
const logged = await post(process.env.APP_PASSWORD);
assert.equal(logged.status, 200);
const setCookie = logged.headers.get('set-cookie');
assert.match(setCookie, /HttpOnly/i);
assert.match(setCookie, /SameSite=strict/i);
assert.match(setCookie, /Secure/i);
assert.equal(logged.headers.has('x-middleware-set-cookie'), false);
const cookie = setCookie.split(';')[0];
const headers = { Cookie: cookie };
const session = await (await request('/api/auth/session', { headers })).json();
assert.equal(session.user.id, process.env.SINGLE_USER_ID);
const tradesResponse = await request('/api/trades', { headers });
assert.equal(tradesResponse.status, 200);
const trades = (await tradesResponse.json()).data;
assert.equal(trades.length, Number(process.env.SMOKE_EXPECTED_TRADES ?? 12));
assert.equal(trades.filter((row) => row.source_type === 'unclassified').length, Number(process.env.SMOKE_EXPECTED_UNCLASSIFIED ?? 2));
const notes = await (await request('/api/notes', { headers })).json();
assert.equal(notes.data.length, Number(process.env.SMOKE_EXPECTED_NOTES ?? 6));
for (const path of ['accounts', 'playbooks', 'notes', 'rules']) assert.equal((await request('/api/' + path, { headers })).status, 200);
assert.equal((await request('/api/rules', { method: 'PATCH', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ changedRows: [{ id: 'forged', user_id: '22222222-2222-4222-8222-222222222222', rule_text: 'forged' }], deletedIds: [] }) })).status, 400);
assert.equal((await request('/api/rules', { method: 'PATCH', headers: { ...headers, Origin: 'https://foreign.example', 'Content-Type': 'application/json' }, body: '{}' })).status, 403);
assert.equal((await request('/api/trades', { headers: { Cookie: cookie.slice(0,-8) + 'tampered' } })).status, 401);
const logout = await request('/api/auth/logout', { method: 'POST', headers });
assert.equal(logout.status, 200);
assert.match(logout.headers.get('set-cookie'), /Max-Age=0/i);
assert.equal((await request('/api/trades')).status, 401);
console.log('PASS: public login, protected pages/APIs, password, cookie flags, owner reads, forged owner, CSRF, tampering and logout.');
