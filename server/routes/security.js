import express from 'express';
import bcrypt from 'bcryptjs';
import { db } from '../db.js';
import { HttpError, isStrongEnough, nowIso, wrap } from '../lib/util.js';
import { rateLimit } from '../lib/ratelimit.js';
import { createUserNotification, requireAuth, revokeAllSessions } from '../services/auth.js';

const router = express.Router();
const securityLimiter = rateLimit({ windowMs: 10 * 60_000, max: 40, keyPrefix: 'security' });

// Password changes apply immediately: no emailed/authenticator code step.
router.post('/password/request', requireAuth, securityLimiter, wrap(async (req, res) => {
  const currentPassword = String(req.body?.currentPassword || '');
  const newPassword = String(req.body?.newPassword || '');
  const account = await db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
  if (!account || !bcrypt.compareSync(currentPassword, account.password_hash)) {
    throw new HttpError(401, 'Your current password is not correct.');
  }
  if (!isStrongEnough(newPassword)) {
    throw new HttpError(400, 'Your new password must be at least 8 characters and include letters and numbers.');
  }
  if (currentPassword === newPassword) {
    throw new HttpError(400, 'Choose a password you have not used before.');
  }

  const newHash = bcrypt.hashSync(newPassword, 12);
  const isAdmin = req.user.role === 'admin';

  await db.transaction(async () => {
    await db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newHash, req.user.id);
    if (isAdmin) {
      await revokeAllSessions(req.user.id);
    } else {
      await db.prepare(`UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL AND id != ?`)
        .run(nowIso(), req.user.id, req.session.id);
    }
    await createUserNotification(
      req.user.id,
      'Password changed',
      isAdmin
        ? 'Your admin password was changed. Sign in again with the new password.'
        : 'Your KaziLink password was changed. Other devices have been signed out.',
    );
  })();

  res.json({
    changed: true,
    signedOut: isAdmin,
    message: isAdmin
      ? 'Admin password changed. Sign in again with your new password.'
      : 'Password changed. Your other devices have been signed out.',
  });
}));

export default router;
