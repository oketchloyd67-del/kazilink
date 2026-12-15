import crypto from 'node:crypto';
import { db, ensureWallet } from '../db.js';
import { config } from '../config.js';
import { HttpError, addMinutes, clientIp, maskEmail, nowIso, randomToken, sha256, todayKey } from '../lib/util.js';
import { pushToUser } from './push.js';

export function coarseLocation(ip) {
  if (!ip) return '';
  if (ip.includes(':')) return ip.split(':').slice(0, 4).join(':');
  return ip.split('.').slice(0, 3).join('.');
}

export function videoTrialInfo(user) {
  const trialDays = 3;
  if (!user) return { eligible: false, active: false, daysLeft: 0, trialDays, day: 0, expired: false };
  if (user.status === 'active') return { eligible: true, active: true, daysLeft: 0, trialDays, day: 0, expired: false };
  if (user.video_activated_at) return { eligible: true, active: false, daysLeft: 0, trialDays, day: 0, expired: false };
  if (user.status !== 'inactive' || !user.created_at) return { eligible: false, active: false, daysLeft: 0, trialDays, day: 0, expired: false };
  const start = Date.parse(`${todayKey(new Date(user.created_at))}T00:00:00Z`);
  const today = Date.parse(`${todayKey()}T00:00:00Z`);
  const dayIndex = Math.floor((today - start) / 86_400_000);
  const day = dayIndex + 1;
  if (dayIndex < 0 || dayIndex >= trialDays) return { eligible: false, active: false, daysLeft: 0, trialDays, day, expired: dayIndex >= trialDays };
  return { eligible: true, active: false, daysLeft: trialDays - dayIndex, trialDays, day, expired: false };
}

export function videoAccessInfo(user) {
  const trial = videoTrialInfo(user);
  const accountActive = user?.status === 'active';
  const activated = Boolean(user?.video_activated_at);
  return {
    eligible: accountActive || activated || trial.eligible,
    accountActive,
    activated,
    trial,
  };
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
    avatarUrl: user.avatar_url || null,
    createdAt: user.created_at,
    activatedAt: user.activated_at,
    videoActivatedAt: user.video_activated_at || null,
    videoTrial: videoTrialInfo(user),
    videoAccess: videoAccessInfo(user),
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

export function requireVideoAccess(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please log in to continue.' });
  const access = videoAccessInfo(req.user);
  if (access.eligible) return next();
  return res.status(403).json({
    error: 'Your 3-day free video trial has ended. Activate the video tab for KSh 45 to continue, or activate your account for KSh 100 to unlock all tasks.',
    code: 'VIDEO_ACTIVATION_REQUIRED',
    trialExpired: true,
    trial: access.trial,
  });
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

    // Select the session columns we need under explicit aliases. `SELECT s.*, u.*` makes u.id overwrite s.id,
    // which made req.session.id the USER id and broke heartbeat, last-seen and "sign out other devices".
    const row = await db.prepare(`SELECT s.id AS session_id, s.last_seen_at AS session_last_seen, u.*
      FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ?`).get(sha256(token), nowIso());

    if (!row) {
      clearSessionCookie(res);
      return next();
    }

    const now = Date.now();
    const idleMs = config.idleTimeoutMinutes * 60_000;
    if (idleMs && now - new Date(row.session_last_seen).getTime() > idleMs) {
      await db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ?').run(nowIso(), row.session_id);
      clearSessionCookie(res);
      return next();
    }
    if (row.status === 'suspended') return next();

    const { session_id, session_last_seen, ...user } = row;
    req.session = { id: session_id };
    req.user = user;

    if (now - new Date(session_last_seen).getTime() > 60_000) {
      await db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(nowIso(), session_id);
    }
    next();
  } catch (error) {
    console.error('[auth] attachUser error:', error.message);
    next();
  }
}
