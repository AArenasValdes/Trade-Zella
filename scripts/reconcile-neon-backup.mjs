import fs from 'node:fs';
import path from 'node:path';
import { TABLES, sha256, insertStatement, readVerifiedBackup } from './neon-backup.mjs';

const [latestFile, historicalFile, output, evidenceFile] = process.argv.slice(2);
if (!output) throw new Error('Usage: node scripts/reconcile-neon-backup.mjs <latest.json> <historical.json> <output.json>');
const latest = readVerifiedBackup(latestFile, { verifyHistorical: false, allowUnresolvedScreenshots: true });
const historical = readVerifiedBackup(historicalFile);
const identity = (table, row) => JSON.stringify([row.user_id, table === 'daily_journal_notes' ? row.note_date : row.id]);
const canonical = (value) => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])) : value;
const tables = {};
for (const table of TABLES) {
  const rows = [...latest.rows[table] ?? []];
  for (const row of historical.rows[table] ?? []) {
    const found = rows.find((candidate) => identity(table, candidate) === identity(table, row));
    if (!found) rows.push(row);
    else if (JSON.stringify(canonical(found)) !== JSON.stringify(canonical(row))) throw new Error('Conflicting source rows; manual review required: ' + table);
  }
  tables['public.' + table] = { rows, rowCount: rows.length };
}
const evidence = evidenceFile ? JSON.parse(fs.readFileSync(evidenceFile, 'utf8')) : {};
for (const row of tables['public.trades'].rows) {
  if (!row.screenshot_path) continue;
  const file = evidence[row.screenshot_path];
  if (!file || sha256(Buffer.from(file.base64, 'base64')) !== file.sha256 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.mime)) throw new Error('Screenshot missing or corrupt');
  row.screenshot_data_url = `data:${file.mime};base64,${file.base64}`;
}
const backup = { project_ref: 'wotwtunkwkevoqguoebk', source_sha256: [latest.checksum, historical.checksum], historical_trade_ids: historical.rows.trades.map((row) => row.id), tables };
const bytes = Buffer.from(JSON.stringify(backup, null, 2));
const sql = 'BEGIN;\n' + TABLES.flatMap((table) => tables['public.' + table].rows.map((row) => {
  const statement = insertStatement(table, row);
  return statement.text.replace('$1', "'" + statement.values[0].replaceAll("'", "''") + "'") + ';';
})).join('\n') + '\nCOMMIT;\n';
const sqlFile = output.replace(/\.json$/, '.sql');
fs.writeFileSync(output, bytes);
fs.writeFileSync(sqlFile, sql);
fs.writeFileSync(output.replace(/\.json$/, '.manifest.json'), JSON.stringify({ json_file: path.basename(output), json_sha256: sha256(bytes), json_bytes: bytes.length, sql_file: path.basename(sqlFile), sql_sha256: sha256(sql), sql_bytes: Buffer.byteLength(sql), sources: backup.source_sha256 }, null, 2));
readVerifiedBackup(output);
console.log(JSON.stringify({ output, sha256: sha256(bytes), rows: Object.fromEntries(TABLES.map((table) => [table, tables['public.'+table].rowCount])) }));
