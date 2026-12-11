import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CODE_PATTERN,
  formatInr,
  generateCode,
  INR_PRICES_PAISE,
  normalizeCode,
} from '../../supabase/functions/_shared/codes.ts';
import { computeEntitlement } from '../../supabase/functions/_shared/plans.ts';
import { hmacSha256Hex, timingSafeEqual } from '../../supabase/functions/_shared/crypto.ts';
import { INR_PRICES_PAISE as UI_INR } from '@/features/billing/india';

describe('codes', () => {
  it('generates readable, valid, unique codes', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) {
      const c = generateCode();
      expect(c).toMatch(/^PD-[A-HJ-KM-NP-Z2-9]{4}-[A-HJ-KM-NP-Z2-9]{4}-[A-HJ-KM-NP-Z2-9]{4}$/);
      expect(CODE_PATTERN.test(c)).toBe(true);
      seen.add(c);
    }
    expect(seen.size).toBe(500);
  });

  it('normalises what people type', () => {
    expect(normalizeCode('  early100 ')).toBe('EARLY100');
    expect(normalizeCode('pd-7kqm w3xh 9tra')).toBe('PD-7KQMW3XH9TRA');
  });

  it('UI and server INR prices match', () => {
    expect(UI_INR).toEqual(INR_PRICES_PAISE);
  });

  it('prices codes in INR', () => {
    expect(INR_PRICES_PAISE.pass).toBe(39_900);
    expect(formatInr(INR_PRICES_PAISE.pass)).toBe('₹399');
    expect(formatInr(INR_PRICES_PAISE.agency)).toBe('₹1,199');
  });
});

describe('lifetime plans', () => {
  const now = new Date('2026-12-11T00:00:00Z');

  it('a lifetime pass is unlimited with no expiry', () => {
    const e = computeEntitlement(
      { plan: 'free', plan_expires_at: null, free_deletions_used: 4, lifetime_plan: 'pass' },
      now,
    );
    expect(e).toMatchObject({
      plan: 'pass',
      unlimited: true,
      isLifetime: true,
      expiresAt: null,
      maxConnections: 1,
    });
  });

  it('an active Agency pass outranks a lifetime Cleanup Pass, then falls back to it', () => {
    const active = computeEntitlement(
      {
        plan: 'agency',
        plan_expires_at: '2026-12-20T00:00:00Z',
        free_deletions_used: 0,
        lifetime_plan: 'pass',
      },
      now,
    );
    expect(active).toMatchObject({ plan: 'agency', isLifetime: false, maxConnections: 5 });
    const later = computeEntitlement(
      {
        plan: 'agency',
        plan_expires_at: '2026-12-20T00:00:00Z',
        free_deletions_used: 0,
        lifetime_plan: 'pass',
      },
      new Date('2027-01-01T00:00:00Z'),
    );
    expect(later).toMatchObject({ plan: 'pass', isLifetime: true, unlimited: true, expiresAt: null });
  });

  it('profiles without lifetime_plan behave as before', () => {
    const e = computeEntitlement({ plan: 'free', plan_expires_at: null, free_deletions_used: 60 }, now);
    expect(e).toMatchObject({ plan: 'free', unlimited: false, freeDeletionsRemaining: 0, isLifetime: false });
  });
});

describe('razorpay signatures', () => {
  it('matches Razorpay’s HMAC-SHA256(order_id|payment_id, secret) scheme', async () => {
    const secret = 'test_secret';
    const expected = createHmac('sha256', secret).update('order_ABC|pay_XYZ').digest('hex');
    const ours = await hmacSha256Hex(secret, 'order_ABC|pay_XYZ');
    expect(ours).toBe(expected);
    expect(timingSafeEqual(ours, expected)).toBe(true);
    expect(timingSafeEqual(ours, expected.replace(/.$/, '0'))).toBe(false);
  });
});
