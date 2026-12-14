import express from 'express';
import { db } from '../db.js';
import { config } from '../config.js';
import {
  HttpError,
  maskPhone,
  normalizePhone,
  nowIso,
  wrap,
} from '../lib/util.js';
import { getSettingInt } from '../lib/settings.js';
import { sendPaymentReceipt } from '../services/email.js';
import { checkCollectionStatus, initiateCollection } from '../services/tuma.js';
import {
  createUserNotification,
  publicUser,
  requireAuth,
} from '../services/auth.js';
import { creditWallet, debitWallet, ensureWallet } from '../wallet.js';

const router = express.Router();

async function latestPayment(userId) {
  return await db.prepare(`SELECT * FROM payments WHERE user_id = ? AND purpose = 'activation'
    ORDER BY id DESC LIMIT 1`).get(userId);
}

// Activates an account as soon as its activation payment is confirmed.
// No email/OTP step: the confirmed M-Pesa payment is the proof of ownership.
export async function activateAccount(user) {
  if (!user || user.status === 'active') return null;
  const payment = await db.prepare(`SELECT * FROM payments WHERE user_id = ? AND purpose = 'activation' AND status = 'paid'
    ORDER BY id DESC LIMIT 1`).get(user.id);
  if (!payment) return null;

  const activatedAt = nowIso();
  await db.transaction(async () => {
    await db.prepare(`UPDATE users SET status = 'active', activated_at = ?, activation_fee_cents = ? WHERE id = ?`)
      .run(activatedAt, payment.amount_cents, user.id);
    await ensureWallet(user.id);

    if (user.referred_by) {
      const existing = await db.prepare('SELECT id FROM affiliate_commissions WHERE payment_id = ?').get(payment.id);
      if (!existing) {
        const commission = Math.round(payment.amount_cents * (config.referralCommissionPercent / 100));
        if (commission > 0) {
          await db.prepare(`INSERT INTO affiliate_commissions (referrer_id, referred_id, payment_id, amount_cents, created_at)
            VALUES (?, ?, ?, ?, ?)`).run(user.referred_by, user.id, payment.id, commission, activatedAt);
          await creditWallet(
            user.referred_by,
            commission,
            'affiliate',
            `20% commission from ${user.username}'s activation`,
            { referredUserId: user.id, paymentId: payment.id },
            user.id,
          );
          await createUserNotification(
            user.referred_by,
            'Affiliate commission earned',
            `You earned ${config.referralCommissionPercent}% commission because @${user.username} activated their account.`,
          );
        }
      }
    }

    await createUserNotification(
      user.id,
      'Account activated',
      'Your account is now active. All earning features are unlocked.',
    );
  })();

  await sendPaymentReceipt({
    to: user.email,
    name: user.first_name,
    title: 'Activation payment received',
    amountCents: payment.amount_cents,
    reference: `ACT-${payment.id}`,
    detail: 'Your KaziLink account is now active. Videos, creator tasks, WhatsApp status tasks, affiliate marketing, Sudoku and the Academy are unlocked.',
  }).catch(() => {});

  return await db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
}

router.get('/', requireAuth, wrap(async (req, res) => {
  const feeCents = await getSettingInt('activation_fee_cents', config.activationFeeCents);
  const payment = await latestPayment(req.user.id);
  const activated = req.user.status !== 'active' && payment?.status === 'paid' ? await activateAccount(req.user) : null;
  res.json({
    status: activated?.status || req.user.status,
    feeCents,
    phone: req.user.phone,
    maskedPhone: maskPhone(req.user.phone),
    latestPayment: payment ? {
      id: payment.id,
      amountCents: payment.amount_cents,
      status: payment.status,
      phone: payment.phone,
      createdAt: payment.created_at,
    } : null,
  });
}));

router.post('/initiate', requireAuth, wrap(async (req, res) => {
  if (req.user.status === 'active') throw new HttpError(409, 'Your account is already active.');
  const phone = normalizePhone(req.body?.phone || req.user.phone);
  if (!phone) throw new HttpError(400, 'Enter a valid M-Pesa phone number.');

  const feeCents = await getSettingInt('activation_fee_cents', config.activationFeeCents);
  await db.prepare(`UPDATE payments SET status = 'cancelled' WHERE user_id = ? AND purpose = 'activation' AND status = 'pending'`)
    .run(req.user.id);

  const created = await db.prepare(`INSERT INTO payments (user_id, purpose, amount_cents, phone, provider, status, created_at)
    VALUES (?, 'activation', ?, ?, 'tuma', 'pending', ?)`)
    .run(req.user.id, feeCents, phone, nowIso());
  const paymentId = Number(created.lastInsertRowid);

  try {
    const collection = await initiateCollection({
      amountCents: feeCents,
      phone,
      reference: `activation-${req.user.public_id}-${paymentId}`,
      purpose: 'activation',
    });
    await db.prepare('UPDATE payments SET provider_ref = ?, status = ?, meta = ? WHERE id = ?')
      .run(collection.providerRef, 'pending', JSON.stringify({ sandbox: collection.sandbox }), paymentId);
  } catch (error) {
    await db.prepare(`UPDATE payments SET status = 'failed', meta = ? WHERE id = ?`)
      .run(JSON.stringify({ error: error.message }), paymentId);
    throw new HttpError(error.status === 503 ? 503 : 502, error.status === 503 ? error.message : 'We could not reach the payment service. Please try again in a moment.');
  }

  res.status(201).json({
    paymentId,
    amountCents: feeCents,
    phone,
    maskedPhone: maskPhone(phone),
    message: 'Approve the M-Pesa request on your phone. Your account activates automatically once it is confirmed.',
  });
}));

router.get('/payment/:id', requireAuth, wrap(async (req, res) => {
  const payment = await db.prepare(`SELECT * FROM payments WHERE id = ? AND user_id = ? AND purpose = 'activation'`)
    .get(Number(req.params.id), req.user.id);
  if (!payment) throw new HttpError(404, 'Payment not found.');

  if (payment.status === 'pending' && !config.tuma.statusFallback) {
    // The Tuma callback flips the row to paid. Polling Tuma costs a credit, so do not do it here.
    return res.json({ status: 'pending', message: 'Waiting for you to approve the M-Pesa request.' });
  }
  if (payment.status === 'pending') {
    let status;
    try {
      status = await checkCollectionStatus(payment.provider_ref);
    } catch {
      return res.json({ status: 'pending', message: 'Still waiting for M-Pesa to respond.' });
    }
    if (status.status === 'paid') {
      await db.prepare(`UPDATE payments SET status = 'paid', paid_at = ? WHERE id = ? AND status = 'pending'`).run(nowIso(), payment.id);
      payment.status = 'paid';
    } else if (status.status === 'failed') {
      await db.prepare(`UPDATE payments SET status = 'failed' WHERE id = ?`).run(payment.id);
      return res.json({ status: 'failed', message: 'The payment was not completed. You can try again.' });
    } else {
      return res.json({ status: 'pending', message: 'Still waiting for you to approve the M-Pesa request.' });
    }
  }

  if (payment.status === 'paid') {
    if (req.user.status === 'active') {
      return res.json({ status: 'paid', active: true, user: publicUser(req.user) });
    }
    const activated = await activateAccount(req.user);
    if (activated) {
      return res.json({
        status: 'paid',
        active: true,
        activated: true,
        user: publicUser(activated),
        message: 'Payment received. Your account is now active.',
      });
    }
    return res.json({ status: 'paid', message: 'Payment received. Your account is being activated.' });
  }

  res.json({ status: payment.status, message: 'This payment was not completed. Start a new payment.' });
}));

router.post('/verify', requireAuth, wrap(async (req, res) => {
  if (req.user.status === 'active') {
    return res.json({ user: publicUser(req.user), alreadyActive: true, message: 'Your account is already active.' });
  }
  const user = await activateAccount(req.user);
  if (!user) throw new HttpError(400, 'Complete your activation payment first.');
  res.json({
    user: publicUser(user),
    activated: true,
    message: 'Congratulations! Your account is active. All features are now unlocked.',
  });
}));

export default router;
