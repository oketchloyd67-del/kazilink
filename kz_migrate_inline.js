import('./server/migrate.js').then(async (m) => {
  try {
    await m.migrate();
    console.log('MIGRATE_DONE');
  } catch (e) {
    console.error('MIGRATE_FAILED', (e && e.stack) || e);
    process.exit(1);
  }
}).catch(e => { console.error('IMPORT_FAILED', e); process.exit(2); });
