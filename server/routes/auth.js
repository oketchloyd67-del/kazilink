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
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password-7291', 12);

const authLimiter = rateLimit({ windowMs: 10 * 60_000, max: 30, keyPrefix: 'auth' });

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

  if (await db.prepare('SELECT id FROM users WHERE lower(email) = ?').get(mail)) {
    throw new HttpError(409, 'An account with this email already exists.');
  }
  if (await db.prepare('SELECT id FROM users WHERE lower(username) = ?').get(uname.toLowerCase())) {
    throw new HttpError(409, 'That username is already taken.');
  }
  if (await db.prepare('SELECT id FROM users WHERE phone = ?').get(normalizedPhone)) {
    throw new HttpError(409, 'That phone number is already registered.');
  }

  let referredBy = null;
  if (ref) {
    const referrer = await db.prepare('SELECT id FROM users WHERE public_id = ? AND role = ?').get(String(ref).trim(), 'user');
    if (referrer) referredBy = referrer.id;
  }

  const passwordHash = bcrypt.hashSync(password, 12);
  let publicId = makePublicId();
  while (await db.prepare('SELECT 1 FROM users WHERE public_id = ?').get(publicId)) publicId = makePublicId();

  const created = await db.prepare(`INSERT INTO users
    (public_id, email, username, password_hash, first_name, last_name, phone, role, status, referred_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'user', 'inactive', ?, ?)`)
    .run(publicId, mail, uname, passwordHash, first, last, normalizedPhone, referredBy, nowIso());

  const userId = Number(created.lastInsertRowid);
  await ensureWallet(userId);
  await createUserNotification(
    userId,
    `${timeGreeting()}, @${uname}`,
    'Your KaziLink account has been created. Activate it to unlock videos, affiliate marketing, status tasks, Sudoku and the training academy.',
  );

  // Do not auto-login after signup. The user must enter credentials on the login page.
  const existingToken = req.cookies?.[config.cookieName];
  if (existingToken) await revokeSession(existingToken).catch(() => {});
  clearSessionCookie(res);

  const user = await db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  res.status(201).json({
    user: publicUser(user),
    message: 'Account created. Log in with your email and password to continue.',
  });
}));

router.post('/login', authLimiter, wrap(async (req, res) => {
  const { email, password, deviceId } = req.body || {};
  const identifier = String(email || '').trim().toLowerCase();
  const user = await db.prepare("SELECT * FROM users WHERE (lower(email) = ? OR lower(username) = ?) AND role = 'user'")
    .get(identifier, identifier);

  const valid = bcrypt.compareSync(String(password || ''), user?.password_hash || DUMMY_HASH);
  if (!user || !valid) throw new HttpError(401, 'Invalid email or password.');
  if (user.status === 'suspended') throw new HttpError(403, 'This account is suspended. Use the in-app support form for help.');

  const dev = String(deviceId || '').slice(0, 100);
  if (!dev) throw new HttpError(400, 'Missing device identifier. Refresh the page and try again.');

  await registerKnownDevice(user.id, dev, req);
  setSessionCookie(res, await createSession(user.id, req, dev));
  res.json(loginPayload(user));
}));

router.post('/logout', wrap(async (req, res) => {
  await revokeSession(req.cookies?.[config.cookieName]);
  clearSessionCookie(res);
  res.json({ ok: true });
}));

router.post('/logout-all', requireAuth, wrap(async (req, res) => {
  await revokeAllSessions(req.user.id);
  clearSessionCookie(res);
  res.json({ ok: true });
}));

router.get('/me', wrap(async (req, res) => {
  // attachUser already runs for all /api routes via index.js middleware
  if (!req.user) return res.status(401).json({ user: null });
  res.json({ user: publicUser(req.user) });
}));

router.post('/avatar', requireAuth, wrap(async (req, res) => {
  const image = String(req.body?.image || '');
  const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(image);
  if (!match) throw new HttpError(400, 'Upload a JPG, PNG or WebP photo.');
  if (match[2].length > 400_000) throw new HttpError(400, 'Photo is too large. Choose a smaller one.');

  await db.prepare('UPDATE users SET avatar_url = ? WHERE id = ?').run(image, req.user.id);
  const user = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  res.json({ user: publicUser(user), message: 'Profile photo updated.' });
}));

router.delete('/avatar', requireAuth, wrap(async (req, res) => {
  await db.prepare('UPDATE users SET avatar_url = NULL WHERE id = ?').run(req.user.id);
  const user = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  res.json({ user: publicUser(user), message: 'Profile photo removed.' });
}));

router.post('/heartbeat', requireAuth, wrap(async (req, res) => {
  await db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(nowIso(), req.session.id);
  res.json({ ok: true, idleTimeoutMinutes: config.idleTimeoutMinutes });
}));

router.post('/admin/login', authLimiter, wrap(async (req, res) => {
  const { email, password, deviceId } = req.body || {};
  const user = await db.prepare('SELECT * FROM users WHERE lower(email) = ? AND role = ?')
    .get(String(email || '').trim().toLowerCase(), 'admin');
  if (!user || !bcrypt.compareSync(String(password || ''), user.password_hash)) {
    throw new HttpError(401, 'Invalid admin credentials. Only admin accounts can sign in here.');
  }
  const dev = String(deviceId || 'admin-console').slice(0, 100);
  setSessionCookie(res, await createSession(user.id, req, dev));
  res.json({ user: publicUser(user), admin: true, greeting: `${timeGreeting()}, @${user.username}` });
}));

export default router;
