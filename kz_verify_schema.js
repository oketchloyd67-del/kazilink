import('./server/db.js').then(async (m) => {
  const db = m.db;
  try {
    await db.exec('SELECT 1');
    const cols = await db.query("SELECT column_name FROM information_schema.columns WHERE table_name='user_security' ORDER BY ordinal_position");
    console.log('user_security columns:', cols.rows.map(r => r.column_name).join(', '));
    const otp = await db.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name='otp_codes'");
    console.log('otp_codes present?:', otp.rows.length === 1);
    const twofa = await db.query("SELECT pg_get_constraintdef(c.oid) AS def FROM pg_constraint c JOIN pg_class t ON c.conrelid=t.oid JOIN pg_namespace n ON t.relnamespace=n.oid WHERE t.relname='user_security' AND c.contype='c' AND c.conname ILIKE '%twofa_method%'");
    console.log('twofa_method check:', JSON.stringify(twofa.rows.map(r => r.def)));
  } catch (e) {
    console.error('verify failed', e);
  }
});
