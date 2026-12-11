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
): Promise<{ code: string; plan: PaidPlanId; newlyIssued: boolean }> {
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
    if (row.newly_issued && row.buyer_email) {
      await emailCode(row.buyer_email, row.code, row.plan, order).catch((err) =>
        log.error('code_email_failed', { orderId: order.id, ...errorFields(err) }),
      );
    }
    log.info('code_issued', { orderId: order.id, newlyIssued: row.newly_issued, plan: row.plan });
    return { code: row.code, plan: row.plan, newlyIssued: row.newly_issued };
  }
  throw new Error(
    `could not issue code: ${String((lastError as { message?: string })?.message ?? lastError)}`,
  );
}

async function emailCode(to: string, code: string, plan: PaidPlanId, order: CodeOrderRow) {
  const email = purchasedCodeEmail({
    siteUrl: siteUrl(),
    planName: PLANS[plan].name,
    code,
    amountLabel: `${formatInr(order.amount_paise)} INR`,
    orderId: order.razorpay_order_id ?? order.id,
    paidAt: new Date().toISOString(),
  });
  await sendEmail({ to, ...email, tags: [{ name: 'type', value: 'purchased_code' }] });
}
