// India: creates a Razorpay order (INR) to buy a one-time code.
import { requireUser } from '../_shared/auth.ts';
import { INR_PRICES_PAISE } from '../_shared/codes.ts';
import { z } from '../_shared/deps.ts';
import { handler, HttpError, json, parseJson } from '../_shared/http.ts';
import { errorFields, log } from '../_shared/log.ts';
import { PLANS } from '../_shared/plans.ts';
import { enforceRateLimit } from '../_shared/ratelimit.ts';
import { createRazorpayOrder, requireRazorpay } from '../_shared/razorpay.ts';
import { adminClient } from '../_shared/supabase.ts';

const Body = z.object({ plan: z.enum(['pass', 'agency']) });

Deno.serve(
  handler({ name: 'razorpay-create-order', methods: ['POST'] }, async (req) => {
    const user = await requireUser(req);
    const { plan } = await parseJson(req, Body);
    const cfg = requireRazorpay();
    await enforceRateLimit('razorpay-create-order', `user:${user.id}`, 20, 3600);

    const amountPaise = INR_PRICES_PAISE[plan];
    const db = adminClient();
    const { data: row, error } = await db
      .from('code_orders')
      .insert({ user_id: user.id, plan, amount_paise: amountPaise, buyer_email: user.email })
      .select('id')
      .single();
    if (error) throw new Error(error.message);

    let order;
    try {
      order = await createRazorpayOrder(cfg, {
        amountPaise,
        receipt: row.id,
        notes: { code_order_id: row.id, plan, product: 'PinDeleter code' },
      });
    } catch (err) {
      log.error('razorpay_order_failed', errorFields(err));
      await db.from('code_orders').update({ status: 'failed' }).eq('id', row.id);
      throw new HttpError(
        502,
        'order_failed',
        'Razorpay is unavailable right now. Please try again shortly.',
      );
    }

    const { error: upErr } = await db
      .from('code_orders')
      .update({ razorpay_order_id: order.id })
      .eq('id', row.id);
    if (upErr) throw new Error(upErr.message);

    return json(req, {
      orderId: order.id,
      amount: amountPaise,
      currency: 'INR',
      keyId: cfg.keyId,
      description: `${PLANS[plan].name} code (30 days)`,
      email: user.email,
    });
  }),
);
