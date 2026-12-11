import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Ticket } from 'lucide-react';
import { Button } from '@/components/Button';
import { Input } from '@/components/ui';
import { callFunction, errorMessage } from '@/lib/api';
import { celebrate } from '@/lib/confetti';
import { qk } from '@/lib/queryClient';
import { toast } from '@/stores/ui';
import { PLANS, type PaidPlanId } from '@/config/site';

interface RedeemResult {
  plan: PaidPlanId;
  lifetime: boolean;
  expiresAt: string | null;
}

/** Shared by the Billing page, the checkout modal and the upgrade card on Review. */
export function useRedeemCode(onRedeemed?: (r: RedeemResult) => void) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const redeem = async (code: string) => {
    setBusy(true);
    try {
      const res = await callFunction<RedeemResult>('coupon-redeem', { code });
      await qc.invalidateQueries({ queryKey: qk.profile });
      await qc.invalidateQueries({ queryKey: qk.purchasedCodes });
      void celebrate();
      toast.success(
        'Code applied! 🎉',
        res.lifetime
          ? `You now have ${PLANS[res.plan].name} for life — unlimited deletions.`
          : `${PLANS[res.plan].name} is active. Unlimited deletions for 30 days.`,
      );
      onRedeemed?.(res);
      return true;
    } catch (err) {
      toast.error('Couldn’t apply that code', errorMessage(err));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { redeem, busy };
}

export function RedeemCode({
  initialCode = '',
  compact = false,
  onRedeemed,
}: {
  initialCode?: string;
  compact?: boolean;
  onRedeemed?: (r: RedeemResult) => void;
}) {
  const [code, setCode] = useState(initialCode);
  const { redeem, busy } = useRedeemCode(onRedeemed);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return;
    if (await redeem(code)) setCode('');
  };

  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="flex flex-col gap-2 sm:flex-row"
      aria-label="Apply a code"
    >
      <label htmlFor={compact ? 'code-compact' : 'code'} className="sr-only">
        Code
      </label>
      <Input
        id={compact ? 'code-compact' : 'code'}
        value={code}
        onChange={(e) => setCode(e.target.value.toUpperCase())}
        placeholder="Enter your code, e.g. EARLY100"
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        maxLength={60}
        className={compact ? 'h-11 font-mono tracking-wider' : 'font-mono tracking-wider'}
      />
      <Button
        type="submit"
        variant="dark"
        loading={busy}
        disabled={!code.trim()}
        icon={<Ticket className="h-4 w-4" aria-hidden />}
        className="shrink-0"
      >
        Apply code
      </Button>
    </form>
  );
}
