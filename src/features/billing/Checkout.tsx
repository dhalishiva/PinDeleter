import { lazy, Suspense } from 'react';
import { ArrowRight, Globe, ShieldCheck } from 'lucide-react';
import { Spinner } from '@/components/ui';
import { useAppConfig } from '@/features/config/useAppConfig';
import { formatPrice, PLANS, type PaidPlanId } from '@/config/site';
import { Link } from 'react-router-dom';
import { formatInr, INR_PRICES_PAISE } from './india';
import { RedeemCode } from './RedeemCode';

const PayPalButtonsPanel = lazy(() => import('./PayPalButtonsPanel'));

export function Checkout({ plan, onPaid }: { plan: PaidPlanId; onPaid?: () => void }) {
  const { data: config, isLoading } = useAppConfig();
  const def = PLANS[plan];
  return (
    <div>
      {/* India first: PayPal can't take payments from Indian cards to an Indian seller. */}
      <Link
        to={`/pricing/india?buy=${plan}`}
        className="group mb-5 block rounded-3xl border-2 border-[#FF9933] bg-gradient-to-r from-[#FFF3E6] via-white to-[#E8F7EC] dark:from-[#3A2410] dark:via-raised dark:to-[#0F2E1C] p-4 shadow-card transition hover:-translate-y-0.5 hover:shadow-lift focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#FF9933]/40"
        aria-label={`In India? Pay ${formatInr(INR_PRICES_PAISE[plan])} with UPI, cards or netbanking`}
      >
        <div className="flex items-center gap-3">
          <span className="text-3xl leading-none" aria-hidden>
            🇮🇳
          </span>
          <div className="flex-1">
            <p className="text-lg font-black leading-tight">
              In India?{' '}
              <span className="text-[#C2410C] dark:text-[#FDBA74]">
                Pay {formatInr(INR_PRICES_PAISE[plan])}
              </span>{' '}
              with UPI
            </p>
            <p className="mt-0.5 text-xs font-semibold text-muted">
              GPay · PhonePe · Paytm · RuPay & all cards · netbanking — via Razorpay
            </p>
          </div>
          <span className="hidden items-center gap-1 rounded-full bg-ink px-3 py-2 text-sm font-extrabold text-white sm:inline-flex">
            Pay in ₹ <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden />
          </span>
          <ArrowRight className="h-5 w-5 shrink-0 sm:hidden" aria-hidden />
        </div>
      </Link>

      <p className="mb-2 flex items-center gap-1.5 text-sm font-extrabold">
        <Globe className="h-4 w-4 text-sky" aria-hidden /> Outside India — pay in USD
      </p>
      <div className="mb-4 flex items-center justify-between rounded-2xl bg-tint-violet p-4">
        <div>
          <p className="font-extrabold">{def.name}</p>
          <p className="text-sm text-muted">30 days · one-time payment · no auto-renewal</p>
        </div>
        <p className="text-2xl font-black">
          {formatPrice(def.priceCents)}
          <span className="ml-1 text-sm font-bold text-muted">USD</span>
        </p>
      </div>
      {isLoading ? (
        <div className="flex justify-center py-8">
          <Spinner />
        </div>
      ) : config?.paypalClientId ? (
        <Suspense
          fallback={
            <div className="flex justify-center py-8">
              <Spinner />
            </div>
          }
        >
          <PayPalButtonsPanel clientId={config.paypalClientId} plan={plan} onPaid={onPaid} />
        </Suspense>
      ) : (
        <p role="alert" className="rounded-2xl bg-sunflower-soft p-4 text-sm font-semibold">
          Payments are temporarily unavailable. Please try again later or contact support.
        </p>
      )}
      <p className="mt-4 flex items-start gap-2 text-xs text-muted">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />
        Pay with PayPal or a debit/credit card (no PayPal account needed). Prices are in USD; PayPal may show
        the amount converted into your local currency. Card details go straight to PayPal — we never see them.
        {config?.paypalEnv === 'sandbox' && config.paypalClientId
          ? ' (PayPal sandbox — test payments only.)'
          : ''}
      </p>
      <div className="mt-5 space-y-4 border-t border-line pt-5">
        <div>
          <p className="mb-2 text-sm font-extrabold">Have a code?</p>
          <RedeemCode compact onRedeemed={() => onPaid?.()} />
        </div>
      </div>
    </div>
  );
}
