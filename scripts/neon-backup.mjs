import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

export const TABLES = ['profiles', 'trading_accounts', 'playbooks', 'trades', 'daily_journal_notes', 'personal_trading_rules', 'ai_usage_ledger'];
export const sha256 = (value) => createHash('sha256').update(value).digest('hex');

export function readVerifiedBackup(filename, { verifyHistorical = true, allowUnresolvedScreenshots = false } = {}) {
  const bytes = fs.readFileSync(filename);
  const manifest = JSON.parse(fs.readFileSync(filename.replace(/\.json$/, '.manifest.json'), 'utf8'));
  if (sha256(bytes) !== manifest.json_sha256 || bytes.length !== manifest.json_bytes) throw new Error('Backup JSON integrity mismatch');
  const sqlBytes = fs.readFileSync(path.join(path.dirname(filename), path.basename(manifest.sql_file)));
  if (sha256(sqlBytes) !== manifest.sql_sha256 || sqlBytes.length !== manifest.sql_bytes) throw new Error('Backup SQL integrity mismatch');
  const backup = JSON.parse(bytes);
  const rows = {};
  for (const table of TABLES) {
    const entry = backup.tables['public.' + table];
    if (!entry && table === 'ai_usage_ledger') continue;
    if (!entry || !Array.isArray(entry.rows) || entry.rowCount !== entry.rows.length) throw new Error('Missing or invalid table: ' + table);
    rows[table] = entry.rows;
  }
  if (verifyHistorical) {
    const ids = backup.historical_trade_ids ?? rows.trades.filter((row) => row.source_type === 'unclassified').map((row) => row.id);
    if (ids.length !== 6 || ids.some((id) => !rows.trades.some((row) => row.id === id && row.source_type === 'unclassified'))) throw new Error('Expected six intact unclassified historical trades');
  }
  if (!allowUnresolvedScreenshots && rows.trades.some((row) => row.screenshot_path && !row.screenshot_data_url)) throw new Error('Migrate referenced storage objects before importing this backup');
  return { backup, rows, checksum: sha256(bytes), ledgerComplete: Array.isArray(rows.ai_usage_ledger) };
}

export function insertStatement(table, row) {
  if (!TABLES.includes(table)) throw new Error('Invalid table');
  const columns = Object.keys(row);
  if (!columns.length || columns.some((name) => !/^[a-z][a-z0-9_]*$/.test(name))) throw new Error('Invalid columns');
  return { text: `insert into public.${table} (${columns.join(', ')}) select ${columns.map((name) => 'r.'+name).join(', ')} from jsonb_populate_record(null::public.${table}, $1::jsonb) r`, values: [JSON.stringify(row)] };
}

export async function verifyImportedRows(query, rows) {
  for (const table of TABLES) {
    if (!rows[table]) continue;
    const result = await query(`select to_jsonb(t) as row from public.${table} t`);
    const actual = result.rows.map((record) => record.row);
    if (actual.length !== rows[table].length) throw new Error('Row count mismatch: '+table);
    for (const expected of rows[table]) {
      const found = actual.find((row) => row.user_id === expected.user_id && (table === 'daily_journal_notes' ? row.note_date === expected.note_date : row.id === expected.id));
      if (!found) throw new Error('Missing imported row: '+table);
      // Compare every original column in PostgreSQL, including numeric precision and timestamps.
      const columns = Object.keys(expected);
      const comparison = await query(`select to_jsonb(t) @> $1::jsonb as matches from public.${table} t where ${table === 'profiles' ? 'id = $2::uuid' : table === 'daily_journal_notes' ? 'user_id = $2::uuid and note_date = $3::date' : 'user_id = $2::uuid and id = $3'}`,
        table === 'profiles' ? [JSON.stringify(expected), expected.id] : [JSON.stringify(expected), expected.user_id, table === 'daily_journal_notes' ? expected.note_date : expected.id]);
      if (!columns.length || comparison.rows[0]?.matches !== true) throw new Error('Imported row differs: '+table);
    }
  }
}
