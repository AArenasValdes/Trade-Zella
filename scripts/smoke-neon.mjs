import assert from 'node:assert/strict';
import { Pool, neonConfig } from '@neondatabase/serverless';
import { readVerifiedBackup, verifyImportedRows } from './neon-backup.mjs';

if (!process.env.DATABASE_URL || !process.env.SINGLE_USER_ID || !process.argv[2]) throw new Error('Usage: node --env-file=.env.local scripts/smoke-neon.mjs <verified-backup.json>');
neonConfig.webSocketConstructor = WebSocket;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
const first = await pool.connect();
const second = await pool.connect();
const owner = process.env.SINGLE_USER_ID;
const month = new Date().toISOString().slice(0, 7);
try {
  const source = readVerifiedBackup(process.argv[2]);
  await verifyImportedRows(first.query.bind(first), source.rows);
  const before = (await first.query('select count(*)::int as n from ai_usage_ledger')).rows[0].n;
  await first.query('begin');
  await second.query('begin');
  // A second connection cannot reserve while the month lock is held, even though
  // neither transaction commits. Rollback keeps real budget and history intact.
  const result = await first.query('select reserve_ai_query($1, $2, 0.01) as result', [owner, month]);
  assert.equal(result.rows[0].result.success, true);
  await second.query("set local statement_timeout = '600ms'");
  await assert.rejects(second.query('select reserve_ai_query($1, $2, 0.01)', [owner, month]), (error) => error.code === '57014');
  await second.query('rollback');
  const settled = await first.query("select settle_ai_query($1, $2, 100, 100, 0.00015, 'smoke rollback', 'completed') as result", [result.rows[0].result.ledger_id, owner]);
  assert.equal(settled.rows[0].result.success, true);
  await first.query('rollback');
  await first.query('begin');
  await first.query("insert into ai_usage_ledger (user_id,billing_month,status,reserved_cost_usd,request_timestamp) values ($1,$2,'reserved',5,now()-interval '2 days')", [owner, month]);
  const deniedBudget = await first.query('select reserve_ai_query($1,$2,0.01) as result', [owner, month]);
  assert.equal(deniedBudget.rows[0].result.error, 'budget_exceeded');
  await first.query('rollback');
  await first.query('begin');
  await first.query("insert into ai_usage_ledger (user_id,billing_month,status,reserved_cost_usd) select $1,$2,'reserved',0.01 from generate_series(1,20)", [owner, month]);
  const deniedDaily = await first.query('select reserve_ai_query($1,$2,0.01) as result', [owner, month]);
  assert.equal(deniedDaily.rows[0].result.error, 'daily_limit_exceeded');
  await first.query('rollback');
  assert.equal((await first.query('select count(*)::int as n from ai_usage_ledger')).rows[0].n, before);
  await verifyImportedRows(first.query.bind(first), source.rows);
  console.log('PASS: exact backup rows, two-connection advisory lock, settlement, $5 cap, 20/day; all test writes rolled back.');
} finally {
  await first.query('rollback'); await second.query('rollback');
  first.release(); second.release(); await pool.end();
}
