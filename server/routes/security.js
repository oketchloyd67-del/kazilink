import express from 'express';
import bcrypt from 'bcryptjs';
import { db } from '../db.js';
import { config } from '../config.js';
import {
  HttpError,
  addMinutes,
  isStrongEnough,
  maskEmail,
  nowIso,
  randomToken,
  wrap,
} from '../lib/util.js';
import { rateLimit } from '../lib/ratelimit.js';
import { createUserNotification, requireAuth, revokeAllSessions } from '../services/auth.js';
import { getSecurity } from '../services/security.js';

const router = express.Router();
const securityLimiter = rateLimit({ windowMs: 10 * 60_000, max: 40, keyPrefix: 'security' });

router.get('/security', requireAuth, wrap(async (req, res) => {
  const security = await getSecurity(req.user.id);
  res.json({
    method: 'email',
    maskedEmail: req.user.email ? `${req.user.email.slice(0, 2)}${'*'.repeat(Math.max(2, req.user.email.split('@')[0].length - 2))}@${req.user.email.split('@')[1]}` : '',
    availableMethods: [
      { key: 'email', label: 'Email', description: 'Use your email to sign in.' },
    ],
  });
}));

router.post('/password/request', requireAuth, securityLimiter, wrap(async (req, res) => {
  const currentPassword = String(req.body?.currentPassword || '');
  const newPassword = String(req.body?.newPassword || '');
  if (!bcrypt.compareSync(currentPassword, req.user.password_hash)) {
    throw new HttpError(401, 'Your current password is not correct.');
  }
  if (!isStrongEnough(newPassword)) {
    throw new HttpError(400, 'Your new password must be at least 8 characters and include letters and numbers.');
  }
  if (currentPassword === newPassword) {
    throw new HttpError(400, 'Choose a password you have not used before.');
  }
  const newHash = bcrypt.hashSync(newPassword, 12);

  if (req.user.role === 'admin') {
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newHash, req.user.id);
    revokeAllSessions(req.user.id);
    return res.json({
      changed: true,
      message: 'Admin password changed. Sign in again with your new password.',
      signedOut: true,
    });
  }

  db.transaction(() => {
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newHash, req.user.id);
    db.prepare(`UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL AND id != ?`)
      .run(nowIso(), req.user.id, req.session.id);
    createUserNotification(
      req.user.id,
      'Password changed',
      'Your KaziLink password was changed. Other devices have been signed out.',
    );
  })();

  res.json({
    changed: true,
    message: 'Password changed. Your other devices have been signed out.',
  });
}));

export default router;
