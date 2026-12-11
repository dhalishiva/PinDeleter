// Applies a code (launch code like EARLY100, a bought code or a manual one) to the signed-in user.
import { requireUser } from '../_shared/auth.ts';
import { CODE_PATTERN, normalizeCode, REDEEM_MESSAGES, type RedeemError } from '../_shared/codes.ts';
import { z } from '../_shared/deps.ts';
import { handler, HttpError, json, parseJson } from '../_shared/http.ts';
import { log } from '../_shared/log.ts';
import { enforceRateLimit } from '../_shared/ratelimit.ts';
import { adminClient } from '../_shared/supabase.ts';

const Body = z.object({ code: z.string().min(1).max(60) });

Deno.serve(
  handler({ name: 'coupon-redeem', methods: ['POST'] }, async (req) => {
    const user = await requireUser(req);
    const code = normalizeCode((await parseJson(req, Body)).code);
    if (!CODE_PATTERN.test(code)) throw new HttpError(400, 'invalid', REDEEM_MESSAGES.invalid);

    // Slows down guessing: 10 attempts per user per hour.
    await enforceRateLimit('coupon-redeem', `user:${user.id}`, 10, 3600);

    const { data, error } = await adminClient().rpc('redeem_coupon', { p_user_id: user.id, p_code: code });
    if (error) throw new Error(error.message);
    const result = data as
      | { ok: true; plan: string; lifetime: boolean; expiresAt: string | null; source: string }
      | { ok: false; error: RedeemError };

    if (!result.ok) {
      const status = result.error === 'invalid' ? 404 : 409;
      log.info('coupon_rejected', { reason: result.error });
      throw new HttpError(status, result.error, REDEEM_MESSAGES[result.error] ?? REDEEM_MESSAGES.invalid);
    }
    log.info('coupon_redeemed', { plan: result.plan, lifetime: result.lifetime, source: result.source });
    return json(req, {
      plan: result.plan,
      lifetime: result.lifetime,
      expiresAt: result.expiresAt,
    });
  }),
);
