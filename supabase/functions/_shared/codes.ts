// Codes (coupons): generation, normalisation and INR prices for codes bought via Razorpay.
// Dependency-free so it can be unit-tested from both Deno and Vitest.
import type { PaidPlanId } from './plans.ts';

/** Prices in paise for codes bought in India. A bought code = one 30-day pass, like a PayPal purchase. */
export const INR_PRICES_PAISE: Record<PaidPlanId, number> = {
  pass: 39_900,
  agency: 119_900,
};
export const PURCHASED_CODE_DAYS = 30;

// No 0/O, 1/I/L, so codes are easy to read and type.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** e.g. PD-7KQM-W3XH-9TRA (≈59 bits of randomness, unguessable). */
export function generateCode(
  random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n)),
): string {
  const chars: string[] = [];
  const limit = 256 - (256 % ALPHABET.length); // rejection sampling: no modulo bias
  while (chars.length < 12) {
    for (const b of random(16)) {
      if (b < limit && chars.length < 12) chars.push(ALPHABET[b % ALPHABET.length]!);
    }
  }
  return `PD-${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}-${chars.slice(8, 12).join('')}`;
}

/** Uppercases, trims and drops spaces so "pd-7kqm w3xh 9tra" still works. */
export function normalizeCode(input: string): string {
  return input.trim().toUpperCase().replace(/\s+/g, '');
}

export const CODE_PATTERN = /^[A-Z0-9-]{4,40}$/;

export function formatInr(paise: number): string {
  return `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}

export type RedeemError =
  | 'invalid'
  | 'expired'
  | 'already_redeemed'
  | 'used_up'
  | 'already_covered'
  | 'no_profile';

export const REDEEM_MESSAGES: Record<RedeemError, string> = {
  invalid: 'That code doesn’t exist. Check for typos and try again.',
  expired: 'This code has expired or is no longer active.',
  already_redeemed: 'You’ve already used this code on your account.',
  used_up: 'This code has reached its limit and can’t be used any more.',
  already_covered: 'Your current plan already includes everything this code gives. Keep it for someone else!',
  no_profile: 'Your account isn’t fully set up yet. Sign out, sign in again and retry.',
};
