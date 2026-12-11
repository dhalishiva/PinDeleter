// India: pay in INR (UPI, cards, netbanking) with Razorpay and get a one-time code.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Copy, IndianRupee } from 'lucide-react';
import { Button } from '@/components/Button';
import { callFunction, errorMessage } from '@/lib/api';
import { qk } from '@/lib/queryClient';
import { toast } from '@/stores/ui';
import { useAppConfig } from '@/features/config/useAppConfig';
import { PLANS, type PaidPlanId } from '@/config/site';
import { useRedeemCode } from './RedeemCode';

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

interface RazorpayInstance {
  open: () => void;
  on: (event: 'payment.failed', cb: (resp: { error?: { description?: string } }) => void) => void;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayInstance;
  }
}

let scriptPromise: Promise<void> | null = null;
function loadRazorpay(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  scriptPromise ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      scriptPromise = null;
      reject(new Error('Razorpay could not load. Check that an ad blocker isn’t blocking razorpay.com.'));
    };
    document.body.appendChild(s);
  });
  return scriptPromise;
}

export function formatInr(paise: number) {
  return `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}

export function BuyCodeIndia({ plan, onApplied }: { plan: PaidPlanId; onApplied?: () => void }) {
  const { data: config } = useAppConfig();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const { redeem, busy: applying } = useRedeemCode(() => onApplied?.());

  if (!config?.razorpayEnabled) return null;
  const price = config.inrPricesPaise?.[plan];

  const buy = async () => {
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
            const res = await callFunction<{ code: string }>('razorpay-verify', {
              orderId: resp.razorpay_order_id,
              paymentId: resp.razorpay_payment_id,
              signature: resp.razorpay_signature,
            });
            setCode(res.code);
            await qc.invalidateQueries({ queryKey: qk.purchasedCodes });
            toast.success('Payment successful!', 'Your code is ready below. We’ve also emailed it to you.');
          } catch (err) {
            toast.error(
              'Payment received — code delayed',
              `${errorMessage(err)} Your code will be emailed to you and appear on the Billing page shortly.`,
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

  const copy = async () => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.info('Copy the code manually', code);
    }
  };

  if (code) {
    return (
      <div className="rounded-2xl border-2 border-dashed border-success/50 bg-success/5 p-4">
        <p className="text-sm font-bold">Your {PLANS[plan].name} code</p>
        <div className="mt-2 flex items-center gap-2">
          <code className="flex-1 rounded-xl bg-surface px-3 py-2 text-center font-mono text-lg font-black tracking-widest">
            {code}
          </code>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void copy()}
            icon={
              copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />
            }
          >
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
        <Button className="mt-3 w-full" loading={applying} onClick={() => void redeem(code)}>
          Apply to my account now
        </Button>
        <p className="mt-2 text-xs text-muted">
          Or keep it to gift — each code works once. It’s also in your email.
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-2xl bg-tint-sun p-4">
      <p className="flex items-center gap-2 text-sm font-extrabold">
        <IndianRupee className="h-4 w-4" aria-hidden /> Paying from India?
      </p>
      <p className="mt-1 text-sm text-muted">
        Buy a code with UPI, cards or netbanking via Razorpay, then apply it.
      </p>
      <Button className="mt-3 w-full" variant="dark" loading={busy} onClick={() => void buy()}>
        Buy {PLANS[plan].name} code{price ? ` · ${formatInr(price)}` : ''}
      </Button>
    </div>
  );
}
