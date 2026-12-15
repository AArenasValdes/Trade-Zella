import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { resources, readStatement, changeStatements } from '../src/lib/db/trading-queries.ts';

const owner = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const db = new PGlite();
await db.exec(fs.readFileSync(new URL('../neon/schema.sql', import.meta.url), 'utf8'));
await db.query('insert into profiles (id) values ($1), ($2)', [owner, other]);
const run = async (statement) => db.query(statement.text, statement.values);
test.after(async () => { await db.close(); });

test('all resource reads and writes bind server owner; reject client owner and SQL identifiers', async () => {
  for (const resource of Object.keys(resources)) {
    const statement = readStatement(resource, owner);
    assert.deepEqual(statement.values, [owner]);
    assert.match(statement.text, /where user_id = \$1/);
    assert.throws(() => changeStatements(resource, owner, { changedRows: [{ id: 'x', user_id: other }], deletedIds: [] }));
    assert.throws(() => changeStatements(resource, owner, { changedRows: [{ id: 'x', 'name) values (1);--': 'x' }], deletedIds: [] }));
  }
  assert.throws(() => changeStatements('rules', owner, { changedRows: [], deletedIds: [null] }));
});

test('CRUD preserves ownership even with identical IDs; note dates and JSON retain shape', async () => {
  for (const id of [owner, other]) {
    for (const statement of changeStatements('rules', id, { changedRows: [{ id: 'same', rule_text: id, sort_order: 1 }], deletedIds: [] })) await run(statement);
  }
  const result = await run(readStatement('rules', owner));
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].row.rule_text, owner);
  assert.equal('user_id' in result.rows[0].row, false);
  for (const statement of changeStatements('rules', owner, { changedRows: [], deletedIds: ['same'] })) await run(statement);
  assert.equal((await run(readStatement('rules', other))).rows.length, 1);
  for (const statement of changeStatements('notes', owner, { changedRows: [{ note_date: '2026-03-08', pre_market_bias: 'Neutral', timeframe_context: { '1D': { notes: 'Contexto', bias: 'Bullish' } } }], deletedIds: [] })) await run(statement);
  const note = (await run(readStatement('notes', owner))).rows[0].row;
  assert.equal(note.note_date, '2026-03-08');
  assert.deepEqual(note.timeframe_context, { '1D': { notes: 'Contexto', bias: 'Bullish' } });
});

test('constraint errors roll back entire resource batch; reject SVG and remote screenshot data', async () => {
  await assert.rejects(db.transaction(async (tx) => {
    for (const statement of changeStatements('rules', owner, { changedRows: [{ id: 'rollback', rule_text: 'Valid' }, { id: 'invalid', rule_text: '' }], deletedIds: [] })) await tx.query(statement.text, statement.values);
  }));
  assert.equal((await db.query("select count(*)::int as n from personal_trading_rules where id = 'rollback'")).rows[0].n, 0);
  for (const url of ['https://example.com/x.png', 'data:image/svg+xml;base64,PHN2Zz4=']) assert.throws(() => changeStatements('trades', owner, { changedRows: [{ id: 'x', screenshot_data_url: url }], deletedIds: [] }));
});

test('NY wall-clock survives timestamp JSON mapping across DST boundaries', async () => {
  await db.query("insert into trading_accounts (user_id,id,name,firm,initial_balance) values ($1,'acc','Test','Test',100)", [owner]);
  await db.query("insert into trades (user_id,id,account_id,symbol,direction,entry_date,entry_price,exit_price,stop_loss,take_profit,size,status,killzone,timeframe) values ($1,'dst','acc','NQ','Long','2026-03-08 09:35:00',100,101,99,102,1,'Win','Out of NY Window','5m')", [owner]);
  const trade = (await run(readStatement('trades', owner))).rows[0].row;
  assert.equal(trade.entry_date, '2026-03-08T09:35:00');
  assert.equal(trade.source_type, 'unclassified');
});

test('discipline categories persist while historical labels remain valid', async () => {
  for (const tag of ['Ejecución correcta', 'Desviación del plan', 'Entrada anticipada', 'Salida anticipada', 'FOMO (Perseguir Precio)']) {
    await db.query("update trades set psychology_tag = $1 where user_id = $2 and id = 'dst'", [tag, owner]);
    assert.equal((await db.query("select psychology_tag from trades where user_id = $1 and id = 'dst'", [owner])).rows[0].psychology_tag, tag);
  }
  await assert.rejects(db.query("update trades set psychology_tag = 'desconocido' where user_id = $1 and id = 'dst'", [owner]));
});

test('real PostgreSQL functions enforce 20/day, global $5/month and retained reservations', async () => {
  const reserve = async (id, month, cost = 0.01) => (await db.query('select reserve_ai_query($1, $2, $3) as result', [id, month, cost])).rows[0].result;
  for (let i = 0; i < 20; i++) assert.equal((await reserve(owner, '2099-01')).success, true);
  assert.equal((await reserve(owner, '2099-01')).error, 'daily_limit_exceeded');
  const reservation = await reserve(other, '2099-01');
  assert.equal(reservation.success, true);
  const settled = (await db.query("select settle_ai_query($1, $2, 100, 100, 0.00015, 'test', 'completed') as result", [reservation.ledger_id, other])).rows[0].result;
  assert.equal(settled.success, true);
  await db.query("update ai_usage_ledger set request_timestamp = now() - interval '2 days', billing_month = '2099-02', reserved_cost_usd = 0.25 where user_id = $1", [owner]);
  assert.equal((await reserve(other, '2099-02')).error, 'budget_exceeded');
  const summary = (await db.query('select get_ai_budget_summary($1, $2) as result', [other, '2099-02'])).rows[0].result;
  assert.equal(summary.current_month_spent_usd, 5);
  assert.equal(summary.remaining_budget_usd, 0);
});

test('ledger procedures are invoker functions with no PUBLIC execute grant', async () => {
  const result = await db.query("select proname, prosecdef, proacl::text as acl from pg_proc where proname in ('reserve_ai_query','settle_ai_query','get_ai_budget_summary')");
  assert.equal(result.rows.length, 3);
  for (const row of result.rows) {
    assert.equal(row.prosecdef, false);
    assert.equal(/[{,]=X\//.test(row.acl), false);
  }
});
