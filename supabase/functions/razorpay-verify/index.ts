// India: verifies the Razorpay checkout signature and returns the buyer's new code right away.
import { requireUser } from '../_shared/auth.ts';
import { findCodeOrderByRazorpayId, issueCodeForOrder } from '../_shared/code-orders.ts';
import { z } from '../_shared/deps.ts';
import { handler, HttpError, json, parseJson } from '../_shared/http.ts';
import { log } from '../_shared/log.ts';
import { requireRazorpay, verifyPaymentSignature } from '../_shared/razorpay.ts';

const Id = z
  .string()
  .min(5)
  .max(64)
  .regex(/^[A-Za-z0-9_]+$/);
const Body = z.object({
  orderId: Id,
  paymentId: Id,
  signature: z.string().regex(/^[a-fA-F0-9]{64}$/),
});

Deno.serve(
  handler({ name: 'razorpay-verify', methods: ['POST'] }, async (req) => {
    const user = await requireUser(req);
    const body = await parseJson(req, Body);
    const cfg = requireRazorpay();

    const order = await findCodeOrderByRazorpayId(body.orderId);
    if (!order || order.user_id !== user.id) throw new HttpError(404, 'not_found', 'Order not found.');
    if (order.status === 'refunded') throw new HttpError(409, 'refunded', 'This payment was refunded.');

    const valid = await verifyPaymentSignature(cfg.keySecret, body.orderId, body.paymentId, body.signature);
    if (!valid) {
      log.warn('razorpay_signature_invalid', { orderId: order.id });
      throw new HttpError(
        400,
        'invalid_signature',
        'We couldn’t verify this payment. Please contact support.',
      );
    }

    const issued = await issueCodeForOrder(order, body.paymentId);
    return json(req, { code: issued.code, plan: issued.plan });
  }),
);
