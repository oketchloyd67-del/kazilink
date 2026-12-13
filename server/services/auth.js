import crypto from 'node:crypto';
import { db, ensureWallet } from '../db.js';
import { config } from '../config.js';
import { HttpError, addMinutes, clientIp, maskEmail, nowIso, randomToken, sha256 } from '../lib/util.js';
import { pushToUser } from './push.js';
import { getSecurity, verifyTotp, challengeMethod } from './security.js';

export function coarseLocation(ip) {
  if (!ip) return '';
  if (ip.includes(':')) return ip.split(':').slice(0, 4).join(':');
  return ip.split('.').slice(0, 3).join('.');
}

export function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    publicId: user.public_id,
    email: user.email,
    username: user.username,
    firstName: user.first_name,
    lastName: user.last_name,
    fullName: `${user.first_name} ${user.last_name}`,
    phone: user.phone,
    role: user.role,
    status: user.status,
    referredBy: user.referred_by,
    activationFeeCents: user.activation_fee_cents,
    createdAt: user.created_at,
    activatedAt: user.activated_at,
  };
}

export function setSessionCookie(res, token) {
  res.cookie(config.cookieName, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd,
    maxAge: config.sessionTtlMinutes * 60_000,
    path: '/',
  });
}

export function clearSessionCookie(res) {
  res.clearCookie(config.cookieName, { httpOnly: true, sameSite: 'lax', secure: config.isProd, path: '/' });
}

export async function createSession(userId, req, deviceId) {
  const token = randomToken(32);
  const now = new Date();
  await db.prepare(`INSERT INTO sessions (token_hash, user_id, device_id, ip, user_agent, created_at, last_seen_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(
      sha256(token),
      userId,
      deviceId || 'unknown',
      clientIp(req),
      req.headers['user-agent'] || '',
      now.toISOString(),
      now.toISOString(),
      addMinutes(config.sessionTtlMinutes, now),
    );
  return token;
}

export async function revokeSession(token) {
  if (!token) return;
  await db.prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL').run(nowIso(), sha256(token));
}

export async function revokeAllSessions(userId) {
  await db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(nowIso(), userId);
}

export async function registerKnownDevice(userId, deviceId, req) {
  const now = nowIso();
  await db.prepare(`INSERT INTO known_devices (user_id, device_id, ip, user_agent, first_seen_at, last_seen_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, device_id) DO UPDATE SET ip = excluded.ip, user_agent = excluded.user_agent, last_seen_at = excluded.last_seen_at`)
    .run(userId, deviceId, clientIp(req), req.headers['user-agent'] || '', now, now);
}

export function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please log in to continue.' });
  next();
}

export function requireActive(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please log in to continue.' });
  if (req.user.status !== 'active') {
    return res.status(403).json({ error: 'Activate your account to unlock this feature.', code: 'ACTIVATION_REQUIRED' });
  }
  next();
}

export function requireAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please log in to continue.' });
  if (req.user.role !== 'admin') return res.status(404).json({ error: 'Not found.' });
  next();
}

export async function createUserNotification(userId, title, body, url = '/app') {
  await db.prepare('INSERT INTO notifications (user_id, title, body, created_at) VALUES (?, ?, ?, ?)').run(userId, title, body, nowIso());
  await pushToUser(userId, title, body, url).catch(() => {});
}

export async function bootstrapWallet(userId) {
  await ensureWallet(userId);
}

export async function newSessionToken() {
  return crypto.randomBytes(32).toString('base64url');
}

export async function attachUser(req, res, next) {
  try {
    const token = req.cookies?.[config.cookieName];
    if (!token) return next();
    
    const session = await db.prepare('SELECT s.*, u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ?')
      .get(sha256(token), nowIso());
    
    if (!session) {
      res.clearCookie(config.cookieName);
      return next();
    }
    
    req.session = { id: session.id };
    req.user = {
      id: session.user_id,
      public_id: session.public_id,
      email: session.email,
      username: session.username,
      first_name: session.first_name,
      last_name: session.last_name,
      phone: session.phone,
      role: session.role,
      status: session.status,
      referred_by: session.referred_by,
      activation_fee_cents: session.activation_fee_cents,
      created_at: session.created_at,
      activated_at: session.activated_at,
    };
    
    await db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(nowIso(), session.id);
    next();
  } catch (error) {
    console.error('[auth] attachUser error:', error.message);
    next();
  }
}
