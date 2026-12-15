import express from 'express';
import { db } from '../db.js';
import { config } from '../config.js';
import { nowIso, safeEqual, wrap } from '../lib/util.js';
import { callbackOutcome, checkCollectionStatus } from '../services/tuma.js';
import { activateAccount } from './activation.js';
import { activateEnrollment } from './training.js';

const router = express.Router();

/**
 * Tuma -> KaziLink callback. Public URL: https://<api-host>/api/payments/tuma/callback
 * (also accepted on /tuma/webhook for older registrations). It must reach the API host directly,
 * not the Vercel proxy.
 *
 * Tuma does not sign the callback. We check the reference, the amount and the result code, and we
 * only ever move a row from 'pending' to 'paid'/'failed'. Updates are idempotent, so retries are safe.
 */
async function handleTumaCallback(req, res) {
  const secret = config.tuma.webhookSecret;
  if (secret) {
    const supplied = String(req.headers['x-webhook-secret'] || req.query.token || '');
    if (!supplied || !safeEqual(supplied, secret)) return res.status(401).json({ success: false, error: 'Unauthorized' });
  }

  const b = req.body || {};
  const d = b.data || {};
  const refs = [
    b.checkout_request_id, b.merchant_request_id, b.transaction_id, b.reference,
    b.id, b.payment_id, d.checkout_request_id, d.merchant_request_id, d.id,
  ].filter(Boolean).map(String);
  if (!refs.length) return res.json({ success: true, message: 'Callback received', ignored: 'no reference' });

  const outcome = callbackOutcome(b);

  for (const ref of new Set(refs)) {
    for (const table of ['payments', 'course_payments']) {
      const row = await db.prepare(`SELECT id, status, provider_ref, amount_cents FROM ${table} WHERE provider_ref = ?`).get(ref);
      if (!row) continue;
      if (row.status !== 'pending') return res.json({ success: true, message: 'Callback received', already: row.status });

      let status = outcome.status;
      if (status === 'paid' && !outcome.okCode) status = 'pending';
      const paidAmount = row.amount_cents / 100;
      if (status === 'paid' && Number.isFinite(outcome.amount) && Math.abs(outcome.amount - paidAmount) > 0.01) {
        console.error('[tuma] callback amount mismatch', outcome.amount, paidAmount);
        status = 'pending';
      }

      // Optional hard check against Tuma. It costs a credit, so it is off unless enabled.
      if (config.tuma.statusFallback) {
        try {
          const verified = await checkCollectionStatus(row.provider_ref);
          status = verified.status;
        } catch (e) {
          console.error('[tuma] callback verification failed:', e.message);
        }
      }

      if (status === 'paid') {
        await db.prepare(`UPDATE ${table} SET status = 'paid', paid_at = ? WHERE id = ? AND status = 'pending'`).run(nowIso(), row.id);
        if (table === 'payments') {
          const pay = await db.prepare('SELECT user_id, purpose FROM payments WHERE id = ?').get(row.id);
          if (pay?.purpose === 'activation') {
            const owner = await db.prepare('SELECT * FROM users WHERE id = ?').get(pay.user_id);
            await activateAccount(owner).catch((e) => console.error('[tuma] activation after callback failed:', e.message));
          } else if (pay?.purpose === 'video') {
            try {
              await db.prepare('UPDATE users SET video_activated_at = COALESCE(video_activated_at, ?) WHERE id = ?')
                .run(nowIso(), pay.user_id);
            } catch (e) {
              console.error('[tuma] video activation after callback failed:', e.message);
            }
          }
        } else if (table === 'course_payments') {
          // Finish the enrollment here too, so it completes even if the member closed the page.
          try {
            const pay = await db.prepare('SELECT * FROM course_payments WHERE id = ?').get(row.id);
            const course = pay ? await db.prepare('SELECT * FROM training_courses WHERE id = ?').get(pay.course_id) : null;
            const existing = pay ? await db.prepare('SELECT id FROM training_enrollments WHERE user_id = ? AND payment_id = ?').get(pay.user_id, pay.id) : null;
            if (pay && course && !existing) await activateEnrollment(pay.user_id, course, pay);
          } catch (e) {
            console.error('[tuma] training enrollment after callback failed:', e.message);
          }
        }
        return res.json({ success: true, message: 'Callback received', status: 'paid' });
      }
      if (status === 'failed') {
        await db.prepare(`UPDATE ${table} SET status = 'failed' WHERE id = ? AND status = 'pending'`).run(row.id);
        return res.json({ success: true, message: 'Callback received', status: 'failed' });
      }
      return res.json({ success: true, message: 'Callback received', status: 'pending' });
    }
  }
  res.json({ success: true, message: 'Callback received', ignored: 'unknown reference' });
}

router.post('/tuma/callback', wrap(handleTumaCallback));
router.post('/tuma/webhook', wrap(handleTumaCallback));

export default router;
