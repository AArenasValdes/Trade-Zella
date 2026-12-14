import { Pool, neonConfig } from '@neondatabase/serverless';
import { TABLES, readVerifiedBackup, insertStatement, verifyImportedRows } from './neon-backup.mjs';

if (!process.env.DATABASE_URL || !process.argv[2]) throw new Error('Usage: node --env-file=.env.local scripts/complete-neon-import.mjs <reconciled-backup.json>');
const source = readVerifiedBackup(process.argv[2]);
if (!source.ledgerComplete) throw new Error('Complete ledger required');
neonConfig.webSocketConstructor = WebSocket;
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const client = await pool.connect();
let inserted = 0;
try {
  await client.query('begin');
  await client.query('lock table profiles, trading_accounts, playbooks, trades, daily_journal_notes, personal_trading_rules, ai_usage_ledger in share row exclusive mode');
  for (const table of TABLES) {
    for (const row of source.rows[table]) {
      const predicate = table === 'profiles' ? 'id = $1::uuid' : table === 'ai_usage_ledger' ? 'id = $1::uuid' : table === 'daily_journal_notes' ? 'user_id = $1::uuid and note_date = $2::date' : 'user_id = $1::uuid and id = $2';
      const values = table === 'profiles' || table === 'ai_usage_ledger' ? [row.id] : [row.user_id, table === 'daily_journal_notes' ? row.note_date : row.id];
      const exists = await client.query(`select 1 from public.${table} where ${predicate}`, values);
      if (!exists.rows.length) {
        const statement = insertStatement(table, row);
        await client.query(statement.text, statement.values);
        inserted++;
      }
    }
  }
  // Existing rows must already match; this command never overwrites them.
  await verifyImportedRows(client.query.bind(client), source.rows);
  await client.query('update private.migration_state set source_sha256 = $1, ledger_source_complete = true, migrated_at = now() where id = 1', [source.checksum]);
  await client.query('commit');
  console.log(JSON.stringify({ inserted, trades: source.rows.trades.length, historical: 6, ledger: source.rows.ai_usage_ledger.length, ledgerComplete: true, sha256: source.checksum }));
} catch (error) {
  await client.query('rollback');
  console.error('Import rolled back:', error instanceof Error ? error.message : 'unknown error');
  process.exitCode = 1;
} finally { client.release(); await pool.end(); }
