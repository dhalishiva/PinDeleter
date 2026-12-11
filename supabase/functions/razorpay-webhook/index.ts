// India: Razorpay webhooks. Safety net that activates the plan (and emails the receipt) even if the
// buyer closed the tab before the checkout callback ran. Idempotent by event id.
import { findCodeOrderByRazorpayId, fulfillOrder } from '../_shared/code-orders.ts';
import { env } from '../_shared/env.ts';
import { errorJson, handler, json } from '../_shared/http.ts';
import { errorFields, log } from '../_shared/log.ts';
import { computeRevocation, type PlanId } from '../_shared/plans.ts';
import { verifyWebhookSignature } from '../_shared/razorpay.ts';
import { adminClient } from '../_shared/supabase.ts';

interface PaymentEntity {
  id: string;
  order_id: string | null;
  amount: number;
  currency: string;
  status: string;
}
interface RazorpayEvent {
  event: string;
  payload: {
    payment?: { entity: PaymentEntity };
    refund?: { entity: { payment_id: string; amount: number } };
  };
}

Deno.serve(
  handler({ name: 'razorpay-webhook', methods: ['POST'] }, async (req) => {
    const raw = await req.text();
    const signature = req.headers.get('x-razorpay-signature') ?? '';
    if (!signature) return errorJson(req, 400, 'missing_signature', 'Missing signature.');
    const ok = await verifyWebhookSignature(env('RAZORPAY_WEBHOOK_SECRET'), raw, signature);
    if (!ok) {
      log.warn('razorpay_webhook_signature_invalid', {});
      return errorJson(req, 400, 'invalid_signature', 'Signature verification failed.');
    }

    let event: RazorpayEvent;
    try {
      event = JSON.parse(raw) as RazorpayEvent;
    } catch {
      return errorJson(req, 400, 'invalid_json', 'Invalid JSON.');
    }

    const db = adminClient();
    const eventId =
      req.headers.get('x-razorpay-event-id') ??
      `rzp:${event.event}:${event.payload.payment?.entity.id ?? ''}`;
    const { data: inserted, error: insErr } = await db
      .from('webhook_events')
      .upsert(
        {
          id: eventId,
          event_type: `razorpay.${event.event}`,
          resource_id: event.payload.payment?.entity.id ?? null,
          payload: event,
        },
        { onConflict: 'id', ignoreDuplicates: true },
      )
      .select('id');
    if (insErr) throw new Error(insErr.message);
    if (!inserted?.length) return json(req, { received: true, outcome: 'duplicate' });

    let outcome = 'ignored';
    try {
      const payment = event.payload.payment?.entity;
      if ((event.event === 'payment.captured' || event.event === 'order.paid') && payment?.order_id) {
        const order = await findCodeOrderByRazorpayId(payment.order_id);
        if (!order) outcome = 'unknown_order';
        else if (payment.amount !== order.amount_paise || payment.currency !== 'INR') {
          log.error('razorpay_amount_mismatch', { orderId: order.id, amount: payment.amount });
          outcome = 'amount_mismatch';
        } else {
          await db.from('code_orders').update({ raw_webhook: event }).eq('id', order.id);
          const result = await fulfillOrder(order, payment.id);
          outcome = result.activated ? 'plan_active' : `code_unapplied:${result.reason ?? 'no_user'}`;
        }
      } else if (event.event === 'payment.failed' && payment?.order_id) {
        await db
          .from('code_orders')
          .update({ status: 'failed' })
          .eq('razorpay_order_id', payment.order_id)
          .eq('status', 'created');
        outcome = 'marked_failed';
      } else if (event.event === 'refund.processed' && event.payload.refund) {
        const { data: order } = await db
          .from('code_orders')
          .select('id, coupon_id, user_id, status')
          .eq('razorpay_payment_id', event.payload.refund.entity.payment_id)
          .maybeSingle();
        if (order) {
          await db
            .from('code_orders')
            .update({ status: 'refunded', refunded_at: new Date().toISOString() })
            .eq('id', order.id);
          if (order.coupon_id) {
            const { data: coupon } = await db
              .from('coupons')
              .select('redemptions_count')
              .eq('id', order.coupon_id)
              .single();
            await db.from('coupons').update({ active: false }).eq('id', order.coupon_id);
            // The pass was applied: take back the 30 days it added.
            if (order.status !== 'refunded' && order.user_id && (coupon?.redemptions_count ?? 0) > 0) {
              const { data: profile } = await db
                .from('profiles')
                .select('plan, plan_expires_at')
                .eq('id', order.user_id)
                .single();
              if (profile) {
                const change = computeRevocation(profile as { plan: PlanId; plan_expires_at: string | null });
                await db.from('profiles').update(change).eq('id', order.user_id);
              }
            }
          }
          outcome = 'refunded';
        } else outcome = 'unknown_payment';
      }
      await db.from('webhook_events').update({ processed_at: new Date().toISOString() }).eq('id', eventId);
    } catch (err) {
      log.error('razorpay_webhook_failed', { eventId, ...errorFields(err) });
      await db.from('webhook_events').delete().eq('id', eventId); // let Razorpay retry
      throw err;
    }
    log.info('razorpay_webhook', { eventId, type: event.event, outcome });
    return json(req, { received: true, outcome });
  }),
);
