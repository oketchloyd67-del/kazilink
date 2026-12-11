import { db } from '../db.js';
import { nowIso } from '../lib/util.js';

export async function getSecurity(userId) {
  const row = await db.prepare('SELECT * FROM user_security WHERE user_id = ?').get(userId);
  return row || {
    user_id: userId,
    twofa_method: 'email',
    totp_secret: null,
    totp_confirmed_at: null,
  };
}

export async function ensureSecurityRowAsync(userId) {
  const existing = await db.prepare('SELECT user_id FROM user_security WHERE user_id = ?').get(userId);
  if (!existing) {
    await db.prepare('INSERT INTO user_security (user_id, twofa_method, updated_at) VALUES (?, ?, ?)')
      .run(userId, 'email', nowIso());
  }
}
