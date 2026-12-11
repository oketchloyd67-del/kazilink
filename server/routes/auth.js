import express from 'express';
import bcrypt from 'bcryptjs';
import { db, ensureWallet } from '../db.js';
import { config } from '../config.js';
import {
  HttpError,
  isStrongEnough,
  makePublicId,
  normalizePhone,
  nowIso,
  wrap,
} from '../lib/util.js';
import { rateLimit } from '../lib/ratelimit.js';
import {
  clearSessionCookie,
  createSession,
  createUserNotification,
  publicUser,
  registerKnownDevice,
  requireAuth,
  revokeAllSessions,
  revokeSession,
  setSessionCookie,
} from '../services/auth.js';

const router = express.Router();
const authLimiter = rateLimit({ windowMs: 10 * 60_000, max: 30, keyPrefix: 'auth' });

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password-7291', 12);

function timeGreeting() {
  const hour = Number(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Nairobi', hour: '2-digit', hour12: false,
  }).format(new Date()));
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function loginPayload(user) {
  return {
    user: publicUser(user),
    needsActivation: user.status !== 'active',
    greeting: `${timeGreeting()}, @${user.username}`,
  };
}

router.post('/signup', authLimiter, wrap(async (req, res) => {
  const {
    firstName, lastName, email, username, phone, password, confirmPassword, deviceId, ref,
  } = req.body || {};

  const first = String(firstName || '').trim();
  const last = String(lastName || '').trim();
  if (first.length < 2 || first.length > 40 || !/^[a-zA-Z][a-zA-Z' -]*$/.test(first)) {
    throw new HttpError(400, 'Enter a valid first name.');
  }
  if (last.length < 2 || last.length > 40 || !/^[a-zA-Z][a-zA-Z' -]*$/.test(last)) {
    throw new HttpError(400, 'Enter a valid last name.');
  }

  const mail = String(email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(mail) || mail.length > 120) throw new HttpError(400, 'Enter a valid email address.');

  const uname = String(username || '').trim();
  if (!USERNAME_RE.test(uname)) {
    throw new HttpError(400, 'Username must be 3–20 characters using letters, numbers or underscores.');
  }

  const normalizedPhone = normalizePhone(phone);
  if (!normalizedPhone) throw new HttpError(400, 'Enter a valid Kenyan phone number, e.g. 0712 345 678.');

  if (password !== confirmPassword) throw new HttpError(400, 'Passwords do not match.');
  if (!isStrongEnough(password)) {
    throw new HttpError(400, 'Password must be at least 8 characters and include both letters and numbers.');
  }

  if (db.prepare('SELECT id FROM users WHERE lower(email) = ?').get(mail)) {
    throw new HttpError(409, 'An account with this email already exists.');
  }
  if (db.prepare('SELECT id FROM users WHERE lower(username) = ?').get(uname.toLowerCase())) {
    throw new HttpError(409, 'That username is already taken.');
  }
  if (db.prepare('SELECT id FROM users WHERE phone = ?').get(normalizedPhone)) {
    throw new HttpError(409, 'That phone number is already registered.');
  }

  let referredBy = null;
  if (ref) {
    const referrer = db.prepare('SELECT id FROM users WHERE public_id = ? AND role = ?').get(String(ref).trim(), 'user');
    if (referrer) referredBy = referrer.id;
  }

  const passwordHash = bcrypt.hashSync(password, 12);
  let publicId = makePublicId();
  while (db.prepare('SELECT 1 FROM users WHERE public_id = ?').get(publicId)) publicId = makePublicId();

  const created = db.prepare(`INSERT INTO users
    (public_id, email, username, password_hash, first_name, last_name, phone, role, status, referred_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'user', 'inactive', ?, ?)`)
    .run(publicId, mail, uname, passwordHash, first, last, normalizedPhone, referredBy, nowIso());

  const userId = Number(created.lastInsertRowid);
  ensureWallet(userId);
  createUserNotification(
    userId,
    `${timeGreeting()}, @${uname}`,
    'Your KaziLink account has been created. Activate it to unlock videos, affiliate marketing, status tasks, Sudoku and the training academy.',
  );

  const dev = String(deviceId || '').slice(0, 100) || 'unknown';
  registerKnownDevice(userId, dev, req);
  setSessionCookie(res, createSession(userId, req, dev));

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  res.status(201).json({
    ...loginPayload(user),
    message: 'Account created. Activate your account to start earning.',
  });
}));

router.post('/login', authLimiter, wrap(async (req, res) => {
  const { email, password, deviceId } = req.body || {};
  const identifier = String(email || '').trim().toLowerCase();
  const user = db.prepare('SELECT * FROM users WHERE lower(email) = ? OR lower(username) = ?')
    .get(identifier, identifier);

  const valid = bcrypt.compareSync(String(password || ''), user?.password_hash || DUMMY_HASH);
  if (!user || !valid) throw new HttpError(401, 'Invalid email or password.');
  if (user.status === 'suspended') throw new HttpError(403, 'This account is suspended. Use the in-app support form for help.');

  const dev = String(deviceId || '').slice(0, 100);
  if (!dev) throw new HttpError(400, 'Missing device identifier. Refresh the page and try again.');

  registerKnownDevice(user.id, dev, req);
  setSessionCookie(res, createSession(user.id, req, dev));
  res.json(loginPayload(user));
}));

router.post('/logout', wrap(async (req, res) => {
  revokeSession(req.cookies?.[config.cookieName]);
  clearSessionCookie(res);
  res.json({ ok: true });
}));

router.post('/logout-all', requireAuth, wrap(async (req, res) => {
  revokeAllSessions(req.user.id);
  clearSessionCookie(res);
  res.json({ ok: true });
}));

router.get('/me', wrap(async (req, res) => {
  if (!req.user) return res.status(401).json({ user: null });
  res.json({ user: publicUser(req.user) });
}));

router.post('/heartbeat', requireAuth, wrap(async (req, res) => {
  db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(nowIso(), req.session.id);
  res.json({ ok: true, idleTimeoutMinutes: config.idleTimeoutMinutes });
}));

router.post('/admin/login', authLimiter, wrap(async (req, res) => {
  const { email, password, deviceId } = req.body || {};
  const user = db.prepare('SELECT * FROM users WHERE lower(email) = ? AND role = ?')
    .get(String(email || '').trim().toLowerCase(), 'admin');
  if (!user || !bcrypt.compareSync(String(password || ''), user.password_hash)) {
    throw new HttpError(401, 'Invalid credentials.');
  }
  const dev = String(deviceId || 'admin-console').slice(0, 100);
  setSessionCookie(res, createSession(user.id, req, dev));
  res.json({ user: publicUser(user), admin: true, greeting: `${timeGreeting()}, @${user.username}` });
}));

export default router;
