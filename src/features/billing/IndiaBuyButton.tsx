import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/Button';
import { callFunction, errorMessage } from '@/lib/api';
import { celebrate } from '@/lib/confetti';
import { qk } from '@/lib/queryClient';
import { toast } from '@/stores/ui';
import { useAuth } from '@/features/auth/AuthProvider';
import { useAppConfig } from '@/features/config/useAppConfig';
import { PLANS, type PaidPlanId } from '@/config/site';
import { formatInr, INR_PRICES_PAISE, loadRazorpay } from './india';

interface OrderResponse {
  orderId: string;
  amount: number;
  currency: 'INR';
  keyId: string;
  description: string;
  email: string | null;
}

interface RazorpaySuccess {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

export interface IndiaPurchaseResult {
  code: string;
  plan: PaidPlanId;
  activated: boolean;
  reason?: string;
  expiresAt: string | null;
}

export function IndiaBuyButton({
  plan,
  variant = 'primary',
  autoStart = false,
  onDone,
}: {
  plan: PaidPlanId;
  variant?: 'primary' | 'dark';
  /** open checkout right away (used after sign-up returns to /pricing/india?buy=pass) */
  autoStart?: boolean;
  onDone?: (r: IndiaPurchaseResult) => void;
}) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data: config, isLoading } = useAppConfig();
  const [busy, setBusy] = useState(false);
  const started = useRef(false);
  const price = config?.inrPricesPaise?.[plan] ?? INR_PRICES_PAISE[plan];
  const enabled = !!config?.razorpayEnabled;

  const buy = async () => {
    if (!user) {
      navigate(`/signup?next=${encodeURIComponent(`/pricing/india?buy=${plan}`)}`);
      return;
    }
    setBusy(true);
    try {
      await loadRazorpay();
      const order = await callFunction<OrderResponse>('razorpay-create-order', { plan });
      const Razorpay = window.Razorpay;
      if (!Razorpay) throw new Error('Razorpay could not load.');
      const rzp = new Razorpay({
        key: order.keyId,
        order_id: order.orderId,
        amount: order.amount,
        currency: order.currency,
        name: 'PinDeleter by Kriosity',
        description: order.description,
        prefill: order.email ? { email: order.email } : undefined,
        theme: { color: '#E60023' },
        modal: { ondismiss: () => setBusy(false) },
        handler: async (resp: RazorpaySuccess) => {
          try {
            const res = await callFunction<IndiaPurchaseResult>('razorpay-verify', {
              orderId: resp.razorpay_order_id,
              paymentId: resp.razorpay_payment_id,
              signature: resp.razorpay_signature,
            });
            await qc.invalidateQueries({ queryKey: qk.profile });
            await qc.invalidateQueries({ queryKey: qk.purchasedCodes });
            if (res.activated) {
              void celebrate();
              toast.success(`${PLANS[res.plan].name} is active! 🎉`, 'Unlimited deletions for 30 days.');
            } else {
              toast.info(
                'Payment successful',
                `Your plan already covers this, so we saved it as a code you can gift: ${res.code}`,
              );
            }
            onDone?.(res);
          } catch (err) {
            toast.error(
              'Payment received — activation delayed',
              `${errorMessage(err)} Your plan will activate automatically in a minute, and a receipt is on its way.`,
            );
          } finally {
            setBusy(false);
          }
        },
      });
      rzp.on('payment.failed', (r) => {
        toast.error('Payment failed', r.error?.description ?? 'You have not been charged.');
        setBusy(false);
      });
      rzp.open();
    } catch (err) {
      toast.error('Couldn’t start the payment', errorMessage(err));
      setBusy(false);
    }
  };

  const buyRef = useRef(buy);
  buyRef.current = buy;
  useEffect(() => {
    if (autoStart && enabled && user && !started.current) {
      started.current = true;
      void buyRef.current();
    }
  }, [autoStart, enabled, user]);

  if (!isLoading && !enabled) {
    return (
      <Button className="w-full" variant="secondary" disabled>
        INR payments launching soon
      </Button>
    );
  }

  return (
    <Button className="w-full" variant={variant} loading={busy || isLoading} onClick={() => void buy()}>
      {user ? `Buy for ${formatInr(price)}` : `Sign up & buy for ${formatInr(price)}`}
    </Button>
  );
}
