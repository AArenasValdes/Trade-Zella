import fs from 'node:fs';
import { Pool, neonConfig } from '@neondatabase/serverless';
import { readVerifiedBackup, TABLES, insertStatement, verifyImportedRows } from './neon-backup.mjs';

const filename = process.argv[2];
if (!filename || !process.env.DATABASE_URL || !process.env.SINGLE_USER_ID) throw new Error('Usage: node --env-file=.env.local scripts/migrate-neon.mjs <verified-backup.json>');
const source = readVerifiedBackup(filename);
if (!source.rows.profiles.some((row) => row.id === process.env.SINGLE_USER_ID)) throw new Error('SINGLE_USER_ID does not exist in backup');
neonConfig.webSocketConstructor = WebSocket;
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const client = await pool.connect();
try {
  await client.query('begin');
  const existing = await client.query("select tablename from pg_tables where schemaname = 'public'");
  if (existing.rows.length) throw new Error('Destination must be empty; existing database left untouched');
  await client.query(fs.readFileSync(new URL('../neon/schema.sql', import.meta.url), 'utf8'));
  for (const table of TABLES) {
    for (const row of source.rows[table] ?? []) {
      const statement = insertStatement(table, row);
      await client.query(statement.text, statement.values);
    }
  }
  await verifyImportedRows(client.query.bind(client), source.rows);
  await client.query('insert into private.migration_state (id, source_sha256, ledger_source_complete) values (1, $1, $2)', [source.checksum, source.ledgerComplete]);
  await client.query('commit');
  console.log(JSON.stringify({ imported: Object.fromEntries(TABLES.map((name) => [name, source.rows[name]?.length ?? 0])), sha256: source.checksum, ledgerComplete: source.ledgerComplete }));
} catch (error) {
  await client.query('rollback');
  console.error('Migration rolled back:', error instanceof Error ? error.message : 'unknown error');
  process.exitCode = 1;
} finally { client.release(); await pool.end(); }
