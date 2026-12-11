import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Check, IndianRupee, ShieldCheck, Sparkles, Ticket } from 'lucide-react';
import { Seo } from '@/components/Seo';
import { ButtonLink } from '@/components/Button';
import { cn } from '@/lib/cn';
import { FREE_DELETION_LIMIT, PLAN_MARKETING, PLANS, type PaidPlanId } from '@/config/site';
import { useAuth } from '@/features/auth/AuthProvider';
import { IndiaBuyButton, type IndiaPurchaseResult } from '@/features/billing/IndiaBuyButton';
import { formatInr, INR_PRICES_PAISE } from '@/features/billing/india';
import { useAppConfig } from '@/features/config/useAppConfig';
import { PageHero } from './PageHero';

const ORDER: PaidPlanId[] = ['pass', 'agency'];

export default function PricingIndia() {
  const { user } = useAuth();
  const { data: config } = useAppConfig();
  const [params] = useSearchParams();
  const buy = params.get('buy');
  const autoPlan: PaidPlanId | null = buy === 'pass' || buy === 'agency' ? buy : null;
  const [done, setDone] = useState<IndiaPurchaseResult | null>(null);

  return (
    <>
      <Seo
        title="Pricing for India — pay in ₹ with UPI"
        description="PinDeleter plans for India: Cleanup Pass ₹399, Agency ₹1,199. Pay with UPI, cards or netbanking. One-time payment, no subscription."
        path="/pricing/india"
      />
      <PageHero
        eyebrow="Pricing · India 🇮🇳"
        title={
          <>
            Pay in <span className="text-primary">rupees</span>, with UPI
          </>
        }
      >
        Same plans, priced for India. Pay with UPI, RuPay and other cards or netbanking through Razorpay —
        your plan activates instantly. One-time payment, no subscription.
      </PageHero>

      <section className="pb-12">
        <div className="container-page max-w-4xl">
          {done && (
            <div
              role="status"
              className="mb-8 flex flex-col items-center gap-3 rounded-4xl border-2 border-success/40 bg-success/5 p-6 text-center"
            >
              <CheckCircle2 className="h-10 w-10 text-success" aria-hidden />
              {done.activated ? (
                <>
                  <p className="text-xl font-black">{PLANS[done.plan].name} is active 🎉</p>
                  <p className="text-muted">
                    Unlimited deletions for 30 days. A receipt is on its way to your inbox.
                  </p>
                </>
              ) : (
                <>
                  <p className="text-xl font-black">Payment successful</p>
                  <p className="text-muted">
                    Your current plan already covers this, so we saved it as a code you can gift:{' '}
                    <code className="font-mono font-bold">{done.code}</code>
                  </p>
                </>
              )}
              <ButtonLink to="/app/pins">Start cleaning up</ButtonLink>
            </div>
          )}

          <div className="grid gap-5 md:grid-cols-2">
            {ORDER.map((id) => {
              const plan = PLANS[id];
              const m = PLAN_MARKETING[id];
              const featured = !!m.highlight;
              const paise = config?.inrPricesPaise?.[id] ?? INR_PRICES_PAISE[id];
              return (
                <div
                  key={id}
                  className={cn(
                    'relative flex flex-col rounded-4xl border-2 bg-raised p-6 shadow-card',
                    featured ? 'border-primary/60' : 'border-line',
                  )}
                >
                  {featured && (
                    <span className="absolute -top-3.5 left-1/2 inline-flex -translate-x-1/2 items-center gap-1 rounded-full bg-sunset px-3 py-1 text-xs font-extrabold text-white shadow-glow">
                      <Sparkles className="h-3.5 w-3.5" aria-hidden /> {m.highlight}
                    </span>
                  )}
                  <h2 className="text-xl">{plan.name}</h2>
                  <p className="mt-1 text-sm text-muted">{m.tagline}</p>
                  <p className="mt-5 flex items-baseline gap-1">
                    <span className="text-4xl font-black tracking-tight">{formatInr(paise)}</span>
                    <span className="text-sm font-bold text-muted">INR · one-time</span>
                  </p>
                  <p className="mt-1 text-xs text-muted">Inclusive of all charges</p>
                  <ul className="mt-5 flex-1 space-y-2.5">
                    {m.bullets.map((b) => (
                      <li key={b} className="flex items-start gap-2 text-[0.95rem]">
                        <span className="mt-0.5 rounded-full bg-teal-soft p-0.5">
                          <Check className="h-3.5 w-3.5 text-teal" aria-hidden />
                        </span>
                        {b}
                      </li>
                    ))}
                  </ul>
                  <div className="mt-6">
                    <IndiaBuyButton
                      plan={id}
                      variant={featured ? 'primary' : 'dark'}
                      autoStart={autoPlan === id}
                      onDone={setDone}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="mt-8 grid gap-4 sm:grid-cols-3">
            <div className="rounded-3xl bg-tint-sun p-5">
              <IndianRupee className="h-5 w-5" aria-hidden />
              <p className="mt-2 font-extrabold">UPI, cards & netbanking</p>
              <p className="mt-1 text-sm text-muted">
                Google Pay, PhonePe, Paytm, RuPay, Visa, Mastercard and more.
              </p>
            </div>
            <div className="rounded-3xl bg-tint-teal p-5">
              <ShieldCheck className="h-5 w-5" aria-hidden />
              <p className="mt-2 font-extrabold">Secure with Razorpay</p>
              <p className="mt-1 text-sm text-muted">
                Payment details go straight to Razorpay — we never see them.
              </p>
            </div>
            <div className="rounded-3xl bg-tint-violet p-5">
              <Ticket className="h-5 w-5" aria-hidden />
              <p className="mt-2 font-extrabold">Have a launch code?</p>
              <p className="mt-1 text-sm text-muted">
                {user ? (
                  <Link
                    to="/app/billing"
                    className="font-bold text-primary underline-offset-2 hover:underline"
                  >
                    Apply it on the Billing page →
                  </Link>
                ) : (
                  <>
                    <Link
                      to="/signup?next=%2Fapp%2Fbilling"
                      className="font-bold text-primary underline-offset-2 hover:underline"
                    >
                      Sign up
                    </Link>{' '}
                    and apply it on the Billing page.
                  </>
                )}
              </p>
            </div>
          </div>

          <p className="mt-8 text-center text-sm text-muted">
            Not ready to pay? The free plan gives you {FREE_DELETION_LIMIT} deletions forever.{' '}
            <Link to="/pricing" className="font-bold text-ink underline-offset-2 hover:underline">
              Outside India? See USD pricing
            </Link>
            {' · '}
            <Link to="/refund-policy" className="font-bold text-ink underline-offset-2 hover:underline">
              Refund policy
            </Link>
          </p>
        </div>
      </section>
    </>
  );
}
