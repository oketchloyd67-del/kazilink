import { config } from '../config.js';
import { getSetting } from '../lib/settings.js';

/**
 * Tuma payment service (real API: https://api.tuma.co.ke).
 *
 * 1. POST /auth/token            {email, api_key} -> data.token (JWT, 24h)
 * 2. POST /payment/stk-push      {amount (KES), phone, description, callback_url}
 *                                -> data.checkout_request_id
 * 3. POST /payment/status        {checkout_request_id} -> transaction.status
 *                                (costs 1 credit per call, so it is off by default)
 *
 * Payment confirmation normally arrives on the callback URL. Configurable paths stay so an
 * account with a different API version still works.
 */

export async function getTumaCreds() {
  const baseUrl = (config.tuma.baseUrl || (await getSetting('tuma_base_url', '')) || '').replace(/\/+$/, '');
  const apiKey = config.tuma.apiKey || (await getSetting('tuma_api_key', '')) || '';
  const email = config.tuma.email || (await getSetting('tuma_email', '')) || '';
  return { baseUrl, apiKey, email, configured: Boolean(baseUrl && apiKey && email) };
}

function fail(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

let cachedToken = null;

function tokenExpiry(token) {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    return Number(payload.exp) * 1000 || Date.now() + 3_600_000;
  } catch {
    return Date.now() + 3_600_000;
  }
}

async function getToken(creds) {
  if (cachedToken && cachedToken.apiKey === creds.apiKey && Date.now() < cachedToken.expMs - 60_000) {
    return cachedToken.token;
  }
  const data = await tumaFetch(creds, process.env.TUMA_TOKEN_PATH || '/auth/token', {
    method: 'POST',
    body: JSON.stringify({ email: creds.email, api_key: creds.apiKey }),
    auth: false,
  });
  const token = data?.data?.token;
  if (!token) throw fail(502, data?.message || 'Tuma authentication failed.');
  cachedToken = { token, apiKey: creds.apiKey, expMs: tokenExpiry(token) };
  return token;
}

async function tumaFetch(creds, path, { auth = true, ...options } = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25_000);
  try {
    const token = auth ? await getToken(creds) : null;
    const res = await fetch(`${creds.baseUrl}${path.startsWith('/') ? path : `/${path}`}`, {
      ...options,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options.headers || {}),
      },
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
    if (!res.ok) {
      console.error('[tuma] request failed', res.status, JSON.stringify(data).slice(0, 500));
      if (res.status === 401 && auth) cachedToken = null;
      throw fail(res.status === 401 ? 502 : res.status, data?.message || 'Payment provider rejected the request.');
    }
    return data || {};
  } catch (error) {
    if (error.name === 'AbortError') throw fail(504, 'The payment provider timed out. Please try again.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export function normalizeStatus(data) {
  const raw = String(
    data?.transaction?.status
    || data?.data?.transaction?.status
    || data?.status
    || data?.payment_status
    || data?.state
    || data?.data?.status
    || '',
  ).toLowerCase();
  if (['paid', 'success', 'successful', 'completed', 'complete', 'confirmed'].includes(raw)) return 'paid';
  if (['failed', 'cancelled', 'canceled', 'declined', 'rejected', 'expired', 'timeout'].includes(raw)) return 'failed';
  if (data?.ResultCode === 0 || data?.ResultCode === '0') return 'paid';
  return 'pending';
}

/** In production a missing Tuma config must FAIL, never pretend a payment succeeded. */
function requireLiveOrSandbox(creds) {
  if (creds.configured) return 'live';
  if (config.isProd && process.env.ALLOW_SANDBOX_PAYMENTS !== '1') {
    throw fail(503, 'Payments are temporarily unavailable. Please try again later.');
  }
  return 'sandbox';
}

const DESCRIPTIONS = {
  activation: 'KaziLink account activation',
  video: 'KaziLink video tab activation',
  sudoku: 'KaziLink Sudoku entry',
  training: 'KaziLink training enrollment',
};

export async function initiateCollection({ amountCents, phone, reference, purpose }) {
  const creds = await getTumaCreds();
  if (requireLiveOrSandbox(creds) === 'sandbox') {
    return { provider: 'tuma', providerRef: `sandbox_${Date.now().toString(36)}`, status: 'pending', sandbox: true };
  }
  const data = await tumaFetch(creds, process.env.TUMA_COLLECT_PATH || '/payment/stk-push', {
    method: 'POST',
    body: JSON.stringify({
      amount: Math.round(amountCents) / 100,          // Tuma expects KES, our DB stores cents
      phone,
      description: DESCRIPTIONS[purpose] || 'KaziLink payment',
      callback_url: config.tuma.callbackUrl || undefined,
    }),
  });
  if (data.success === false) throw fail(502, data.message || 'Payment provider rejected the request.');
  const d = data.data || data;
  const providerRef = d.checkout_request_id || d.CheckoutRequestID || d.payment_id || d.id;
  if (!providerRef) throw fail(502, 'Payment provider did not return a checkout reference.');
  return {
    provider: 'tuma',
    providerRef: String(providerRef),
    merchantRef: d.merchant_request_id ? String(d.merchant_request_id) : null,
    status: normalizeStatus(data),
    sandbox: false,
  };
}

/**
 * Ask Tuma for the real status. Each call costs 1 credit, so routes only call this when
 * TUMA_STATUS_FALLBACK=1. Otherwise the callback is the source of truth.
 */
export async function checkCollectionStatus(providerRef) {
  const creds = await getTumaCreds();
  if (requireLiveOrSandbox(creds) === 'sandbox') {
    return { status: 'paid', providerRef }; // dev/sandbox only
  }
  const path = process.env.TUMA_STATUS_PATH || '/payment/status';
  const data = path.includes('{ref}')
    ? await tumaFetch(creds, path.replace('{ref}', encodeURIComponent(providerRef)), { method: 'GET' })
    : await tumaFetch(creds, path, { method: 'POST', body: JSON.stringify({ checkout_request_id: providerRef }) });
  return { status: normalizeStatus(data), providerRef };
}

/** Read a Tuma callback body without trusting it blindly. Amount is in KES. */
export function callbackOutcome(body) {
  const status = normalizeStatus(body);
  const code = body?.result_code ?? body?.ResultCode;
  const okCode = code === undefined || code === null || Number(code) === 0;
  const amount = Number(body?.amount);
  return { status, okCode, amount };
}
