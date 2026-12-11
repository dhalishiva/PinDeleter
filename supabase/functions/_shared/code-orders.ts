// Turns a paid Razorpay order into a one-time code (idempotent) and emails it to the buyer.
import { formatInr, generateCode, PURCHASED_CODE_DAYS } from './codes.ts';
import { siteUrl } from './env.ts';
import { purchasedCodeEmail } from './emails/templates.ts';
import { errorFields, log } from './log.ts';
import { PLANS, type PaidPlanId } from './plans.ts';
import { sendEmail } from './resend.ts';
import { adminClient } from './supabase.ts';

export interface CodeOrderRow {
  id: string;
  user_id: string | null;
  razorpay_order_id: string | null;
  razorpay_payment_id: string | null;
  plan: PaidPlanId;
  amount_paise: number;
  status: 'created' | 'paid' | 'failed' | 'refunded';
  buyer_email: string | null;
  code: string | null;
  paid_at: string | null;
}

const COLUMNS =
  'id, user_id, razorpay_order_id, razorpay_payment_id, plan, amount_paise, status, buyer_email, code, paid_at';

export async function findCodeOrderByRazorpayId(orderId: string): Promise<CodeOrderRow | null> {
  const { data, error } = await adminClient()
    .from('code_orders')
    .select(COLUMNS)
    .eq('razorpay_order_id', orderId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as CodeOrderRow | null) ?? null;
}

/** Issues the code for a paid order. Safe to call from both the checkout callback and the webhook. */
export async function issueCodeForOrder(
  order: CodeOrderRow,
  paymentId: string,
): Promise<{ code: string; plan: PaidPlanId; newlyIssued: boolean; buyerEmail: string | null }> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, error } = await adminClient().rpc('issue_purchase_code', {
      p_order_id: order.id,
      p_payment_id: paymentId,
      p_code: generateCode(),
      p_duration_days: PURCHASED_CODE_DAYS,
    });
    if (error) {
      lastError = error;
      // 23505 = unique violation on the (astronomically unlikely) code collision: retry with a new code.
      if (error.code === '23505') continue;
      throw new Error(error.message);
    }
    const row = (Array.isArray(data) ? data[0] : data) as {
      code: string;
      plan: PaidPlanId;
      newly_issued: boolean;
      buyer_email: string | null;
    };
    log.info('code_issued', { orderId: order.id, newlyIssued: row.newly_issued, plan: row.plan });
    return { code: row.code, plan: row.plan, newlyIssued: row.newly_issued, buyerEmail: row.buyer_email };
  }
  throw new Error(
    `could not issue code: ${String((lastError as { message?: string })?.message ?? lastError)}`,
  );
}

export interface FulfilResult {
  code: string;
  plan: PaidPlanId;
  /** true when the buyer's plan is active now (just activated, or by an earlier call) */
  activated: boolean;
  /** why it wasn't applied (e.g. a lifetime plan already covers it): the code stays usable to gift */
  reason?: string;
  expiresAt: string | null;
}

/**
 * Pays → plan active. Issues the order's code and applies it to the buyer's own account.
 * Idempotent: the checkout callback and the webhook may both call it, in any order.
 */
export async function fulfillOrder(order: CodeOrderRow, paymentId: string): Promise<FulfilResult> {
  const issued = await issueCodeForOrder(order, paymentId);
  let activated = false;
  let reason: string | undefined;
  let expiresAt: string | null = null;

  if (order.user_id) {
    const { data, error } = await adminClient().rpc('redeem_coupon', {
      p_user_id: order.user_id,
      p_code: issued.code,
    });
    if (error) throw new Error(error.message);
    const r = data as { ok: boolean; error?: string; expiresAt?: string | null };
    if (r.ok) {
      activated = true;
      expiresAt = r.expiresAt ?? null;
    } else if (r.error === 'already_redeemed') {
      activated = true; // an earlier call (callback or webhook) already applied it
    } else {
      reason = r.error;
    }
  }

  if (issued.newlyIssued && issued.buyerEmail) {
    await emailOrder(issued.buyerEmail, issued.code, issued.plan, order, activated).catch((err) =>
      log.error('order_email_failed', { orderId: order.id, ...errorFields(err) }),
    );
  }
  log.info('order_fulfilled', { orderId: order.id, activated, reason });
  return { code: issued.code, plan: issued.plan, activated, reason, expiresAt };
}

async function emailOrder(
  to: string,
  code: string,
  plan: PaidPlanId,
  order: CodeOrderRow,
  activated: boolean,
) {
  const email = purchasedCodeEmail({
    siteUrl: siteUrl(),
    planName: PLANS[plan].name,
    code,
    amountLabel: `${formatInr(order.amount_paise)} INR`,
    orderId: order.razorpay_order_id ?? order.id,
    paidAt: new Date().toISOString(),
    activated,
  });
  await sendEmail({ to, ...email, tags: [{ name: 'type', value: 'inr_purchase' }] });
}
