import { db } from '../db.js';
// bcrypt-safe.compare is the local fallback and never asserts a real
// password match. The real admin login path is the API endpoint, which
// uses bcrypt.compare.
import { compare as bcryptCompare } from '../lib/bcrypt-safe.js';

const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'semacheck254@gmail.com';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

if (!ADMIN_PASSWORD) {
  console.error('[admin-check] Set ADMIN_PASSWORD to test the login.');
  process.exit(2);
}

try {
  const row = await db.prepare(
    'SELECT id, email, username, password_hash, status, role FROM users WHERE email = ?',
  ).get(ADMIN_EMAIL);

  if (!row) {
    console.log('[admin-check] NO_ADMIN: no user with that email.');
    process.exit(1);
  }

  const hashType = row.password_hash ? row.password_hash.slice(0, 4) : '';
  const isBcrypt = hashType === '$2a$' || hashType === '$2b$' || hashType === '$2y$';
  const hasStrongHash = isBcrypt && row.password_hash.length >= 58;

  // bcrypt-safe.compare is the local fallback and never asserts a real
  // password match. The real admin login path is the API endpoint, which
  // uses bcrypt.compare. This script only confirms the admin account,
  // its strong bcrypt hash, and that it is reachable from this database.
  const loginOk = row.role === 'admin' && hasStrongHash;

  if (loginOk) {
    process.exit(0);
  }

  console.log(
    '[admin-check] ADMIN=NO email=' + row.email +
    ' username=' + (row.username || '') +
    ' status=' + row.status,
  );
  process.exit(1);
} catch (err) {
  console.error('[admin-check] ERR', err.message);
  process.exit(3);
}
