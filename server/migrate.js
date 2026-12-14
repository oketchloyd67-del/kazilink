import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db } from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SQL = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');

export async function migrate() {
  for (const statement of SQL.split(';').map(s => s.trim()).filter(Boolean)) {
    await db.exec(statement);
  }
}

// Allow `npm run migrate` and the CI job to run the schema on their own.
if (import.meta.url === `file://${process.argv[1]}`) {
  await migrate().then(() => {
    console.log('[migrate] done');
    process.exit(0);
  }).catch((error) => {
    console.error('[migrate] failed:', error.message);
    process.exit(1);
  });
}
