// Frontend copy of the entitlement rules (UX only — the server enforces them).
import { FREE_DELETION_LIMIT, PLANS, type PlanId } from '@/config/site';
import type { Profile } from './types';

export interface Entitlement {
  plan: PlanId;
  isPaidActive: boolean;
  unlimited: boolean;
  freeDeletionsUsed: number;
  freeDeletionsRemaining: number;
  maxConnections: number;
  /** null for free plans and lifetime plans. */
  expiresAt: string | null;
  isLifetime: boolean;
}

const RANK: Record<PlanId, number> = { free: 0, pass: 1, agency: 2 };

export function entitlementFor(
  profile: Pick<Profile, 'plan' | 'plan_expires_at' | 'free_deletions_used'> &
    Partial<Pick<Profile, 'lifetime_plan'>>,
  now = Date.now(),
): Entitlement {
  const expires = profile.plan_expires_at ? new Date(profile.plan_expires_at).getTime() : null;
  const timedActive = profile.plan !== 'free' && expires !== null && expires > now;
  const timedPlan: PlanId = timedActive ? profile.plan : 'free';
  const lifetime = profile.lifetime_plan && profile.lifetime_plan !== 'free' ? profile.lifetime_plan : null;
  const isLifetime = lifetime !== null && RANK[lifetime] >= RANK[timedPlan];
  const plan: PlanId = isLifetime ? lifetime : timedPlan;
  const isPaidActive = plan !== 'free';
  const used = Math.max(0, profile.free_deletions_used);
  return {
    plan,
    isPaidActive,
    unlimited: isPaidActive,
    freeDeletionsUsed: used,
    freeDeletionsRemaining: Math.max(0, FREE_DELETION_LIMIT - used),
    maxConnections: PLANS[plan].maxConnections,
    expiresAt: isPaidActive && !isLifetime ? profile.plan_expires_at : null,
    isLifetime,
  };
}
