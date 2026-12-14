// migrate.cjs - CommonJS wrapper for migrations without top-level await issues
const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath } = require('node:url');

// Load dotenv first
require('dotenv').config();

const __dirname = path.dirname(fileURLToPath(import.meta.url || module.filename));
const SQL = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');

async function migrate() {
  // Dynamically import the ESM db module
  const { db } = await import('./db.js');
  
  for (const statement of SQL.split(';').map(s => s.trim()).filter(Boolean)) {
    await db.exec(statement);
  }
}

if (require.main === module) {
  migrate().then(() => {
    console.log('[migrate] done');
    process.exit(0);
  }).catch((error) => {
    console.error('[migrate] failed:', error.message);
    process.exit(1);
  });
}

module.exports = { migrate };
