// India: prices and Razorpay checkout (UPI, cards, netbanking). Buying activates the plan directly.
import type { PaidPlanId } from '@/config/site';

/** Must match supabase/functions/_shared/codes.ts (INR_PRICES_PAISE). */
export const INR_PRICES_PAISE: Record<PaidPlanId, number> = { pass: 39_900, agency: 119_900 };

export function formatInr(paise: number) {
  return `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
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

export function loadRazorpay(): Promise<void> {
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
