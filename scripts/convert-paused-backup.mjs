import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { TABLES, sha256 } from './neon-backup.mjs';

const input = process.argv[2];
if (!input) throw new Error('Usage: node scripts/convert-paused-backup.mjs <downloaded-cluster.sql>');
const bytes = fs.readFileSync(input);
const dump = bytes.toString('utf8');
const db = new PGlite();
await db.exec(fs.readFileSync(new URL('../neon/schema.sql', import.meta.url), 'utf8'));
const tables = {};
try {
  for (const table of TABLES) {
    const match = dump.match(new RegExp('^COPY public\\.' + table + ' \\(([a-z_, ]+)\\) FROM stdin;\\r?\\n([\\s\\S]*?)^\\\\\\.\\r?$', 'm'));
    if (!match) throw new Error('Missing COPY data for ' + table);
    const columns = match[1].split(',').map((name) => name.trim());
    const known = (await db.query('select column_name from information_schema.columns where table_schema = $1 and table_name = $2', ['public', table])).rows.map((row) => row.column_name);
    if (columns.some((name) => !known.includes(name))) throw new Error('Unknown source columns');
    await db.exec(`copy public.${table} (${columns.join(', ')}) from '/dev/blob'`, { blob: new Blob([match[2]]) });
    const rows = (await db.query(`select to_jsonb(t) as row from public.${table} t`)).rows.map((record) => {
      // Do not add Neon-only default columns to the source snapshot.
      return Object.fromEntries(columns.map((name) => [name, record.row[name]]));
    });
    tables['public.' + table] = { rows, rowCount: rows.length, columns, primaryKey: table === 'profiles' ? ['id'] : ['user_id', table === 'daily_journal_notes' ? 'note_date' : 'id'] };
  }
  const output = input.replace(/\.sql$/, '.json');
  const data = Buffer.from(JSON.stringify({ project_ref: 'wotwtunkwkevoqguoebk', source_file: path.basename(input), source_sql_sha256: sha256(bytes), tables }, null, 2));
  fs.writeFileSync(output, data);
  fs.writeFileSync(output.replace(/\.json$/, '.manifest.json'), JSON.stringify({ json_file: path.basename(output), json_sha256: sha256(data), json_bytes: data.length, sql_file: path.basename(input), sql_sha256: sha256(bytes), sql_bytes: bytes.length, tables_summary: Object.fromEntries(Object.entries(tables).map(([name, table]) => [name, { rowCount: table.rowCount }])) }, null, 2));
  console.log(JSON.stringify({ output, rows: Object.fromEntries(Object.entries(tables).map(([name, table]) => [name, table.rowCount])), sha256: sha256(data) }));
} finally { await db.close(); }
