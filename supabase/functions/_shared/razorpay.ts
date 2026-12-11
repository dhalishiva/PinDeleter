// Razorpay (India, INR): orders API, checkout signature and webhook signature verification.
import { hmacSha256Hex, timingSafeEqual } from './crypto.ts';
import { optionalEnv } from './env.ts';
import { HttpError } from './http.ts';

export interface RazorpayConfig {
  keyId: string;
  keySecret: string;
}

export function razorpayConfig(): RazorpayConfig | null {
  const keyId = optionalEnv('RAZORPAY_KEY_ID');
  const keySecret = optionalEnv('RAZORPAY_KEY_SECRET');
  return keyId && keySecret ? { keyId, keySecret } : null;
}

export function requireRazorpay(): RazorpayConfig {
  const cfg = razorpayConfig();
  if (!cfg) {
    throw new HttpError(503, 'inr_unavailable', 'Paying in INR isn’t available yet. Please try again later.');
  }
  return cfg;
}

export interface RazorpayOrder {
  id: string;
  amount: number;
  currency: string;
  status: string;
  receipt?: string;
}

export async function createRazorpayOrder(
  cfg: RazorpayConfig,
  input: { amountPaise: number; receipt: string; notes: Record<string, string> },
  fetchImpl: typeof fetch = fetch,
): Promise<RazorpayOrder> {
  const res = await fetchImpl('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${btoa(`${cfg.keyId}:${cfg.keySecret}`)}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      amount: input.amountPaise,
      currency: 'INR',
      receipt: input.receipt.slice(0, 40),
      notes: input.notes,
    }),
  });
  if (!res.ok) {
    const body = (await res.text()).slice(0, 300);
    throw new Error(`Razorpay order failed (${res.status}): ${body}`);
  }
  return (await res.json()) as RazorpayOrder;
}

/** Checkout handler signature: HMAC-SHA256(order_id + "|" + payment_id, key_secret). */
export async function verifyPaymentSignature(
  keySecret: string,
  orderId: string,
  paymentId: string,
  signature: string,
): Promise<boolean> {
  const expected = await hmacSha256Hex(keySecret, `${orderId}|${paymentId}`);
  return timingSafeEqual(expected, signature.toLowerCase());
}

/** Webhook signature: HMAC-SHA256(raw body, webhook secret) in the X-Razorpay-Signature header. */
export async function verifyWebhookSignature(
  webhookSecret: string,
  rawBody: string,
  signature: string,
): Promise<boolean> {
  const expected = await hmacSha256Hex(webhookSecret, rawBody);
  return timingSafeEqual(expected, signature.toLowerCase());
}
