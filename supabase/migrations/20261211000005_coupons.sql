-- Coupons / codes: launch codes (e.g. EARLY100), codes bought in INR via Razorpay, manual codes.
-- Also adds lifetime plans (profiles.lifetime_plan), which sit alongside timed passes.

-- ---------------------------------------------------------------------------
-- Lifetime plans
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists lifetime_plan public.plan_tier
  check (lifetime_plan is null or lifetime_plan <> 'free');

create or replace function public.plan_rank(p public.plan_tier)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case p when 'agency' then 2 when 'pass' then 1 else 0 end;
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create type public.coupon_source as enum ('launch', 'purchase', 'manual');

create table public.coupons (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9-]{4,40}$'),
  plan public.plan_tier not null check (plan <> 'free'),
  -- null = lifetime
  duration_days integer check (duration_days is null or duration_days between 1 and 3650),
  max_redemptions integer not null default 1 check (max_redemptions > 0),
  redemptions_count integer not null default 0 check (redemptions_count >= 0),
  active boolean not null default true,
  expires_at timestamptz,
  source public.coupon_source not null default 'manual',
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger coupons_updated_at before update on public.coupons
  for each row execute function public.set_updated_at();

create table public.coupon_redemptions (
  id uuid primary key default gen_random_uuid(),
  coupon_id uuid not null references public.coupons (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  redeemed_at timestamptz not null default now(),
  unique (coupon_id, user_id)
);
create index coupon_redemptions_user_idx on public.coupon_redemptions (user_id, redeemed_at desc);

create table public.code_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  razorpay_order_id text unique,
  razorpay_payment_id text unique,
  plan public.plan_tier not null check (plan <> 'free'),
  amount_paise integer not null check (amount_paise > 0),
  currency text not null default 'INR' check (currency = 'INR'),
  status public.payment_status not null default 'created',
  buyer_email text,
  coupon_id uuid references public.coupons (id) on delete set null,
  code text,
  raw_webhook jsonb,
  paid_at timestamptz,
  refunded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index code_orders_user_idx on public.code_orders (user_id, created_at desc);
create trigger code_orders_updated_at before update on public.code_orders
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Security: coupons are never readable by clients (codes would leak).
-- Users can see their own redemptions and their own bought codes.
-- ---------------------------------------------------------------------------
alter table public.coupons enable row level security;
alter table public.coupon_redemptions enable row level security;
alter table public.code_orders enable row level security;
revoke all on public.coupons, public.coupon_redemptions, public.code_orders from anon, authenticated;

grant select (id, coupon_id, user_id, redeemed_at) on public.coupon_redemptions to authenticated;
create policy "coupon_redemptions: read own" on public.coupon_redemptions
  for select to authenticated using (user_id = (select auth.uid()));

grant select (
  id, user_id, razorpay_order_id, razorpay_payment_id, plan, amount_paise, currency, status,
  code, paid_at, refunded_at, created_at, updated_at
) on public.code_orders to authenticated;
create policy "code_orders: read own" on public.code_orders
  for select to authenticated using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Redeem a code (atomic; called by the coupon-redeem Edge Function with the service role)
-- ---------------------------------------------------------------------------
create or replace function public.redeem_coupon(p_user_id uuid, p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_coupon public.coupons;
  v_profile public.profiles;
  v_active boolean;
  v_base timestamptz;
  v_plan public.plan_tier;
  v_expires timestamptz;
begin
  select * into v_coupon from public.coupons where code = upper(trim(p_code)) for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  if not v_coupon.active or (v_coupon.expires_at is not null and v_coupon.expires_at <= now()) then
    return jsonb_build_object('ok', false, 'error', 'expired');
  end if;
  if exists (select 1 from public.coupon_redemptions where coupon_id = v_coupon.id and user_id = p_user_id) then
    return jsonb_build_object('ok', false, 'error', 'already_redeemed');
  end if;
  if v_coupon.redemptions_count >= v_coupon.max_redemptions then
    return jsonb_build_object('ok', false, 'error', 'used_up');
  end if;

  select * into v_profile from public.profiles where id = p_user_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'no_profile');
  end if;

  -- A lifetime plan of the same or a higher tier already covers this code: don't waste it.
  if v_profile.lifetime_plan is not null
     and public.plan_rank(v_profile.lifetime_plan) >= public.plan_rank(v_coupon.plan) then
    return jsonb_build_object('ok', false, 'error', 'already_covered');
  end if;

  if v_coupon.duration_days is null then
    update public.profiles set lifetime_plan = v_coupon.plan where id = p_user_id;
    v_plan := v_coupon.plan;
    v_expires := null;
  else
    v_active := v_profile.plan <> 'free'
      and v_profile.plan_expires_at is not null
      and v_profile.plan_expires_at > now();
    v_base := case when v_active then v_profile.plan_expires_at else now() end;
    v_plan := case
      when v_active and public.plan_rank(v_profile.plan) > public.plan_rank(v_coupon.plan) then v_profile.plan
      else v_coupon.plan
    end;
    v_expires := v_base + make_interval(days => v_coupon.duration_days);
    update public.profiles set plan = v_plan, plan_expires_at = v_expires where id = p_user_id;
  end if;

  insert into public.coupon_redemptions (coupon_id, user_id) values (v_coupon.id, p_user_id);
  update public.coupons set redemptions_count = redemptions_count + 1 where id = v_coupon.id;

  return jsonb_build_object(
    'ok', true,
    'plan', v_plan,
    'lifetime', v_coupon.duration_days is null,
    'expiresAt', v_expires,
    'source', v_coupon.source
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Issue the code for a paid Razorpay order (atomic + idempotent)
-- ---------------------------------------------------------------------------
create or replace function public.issue_purchase_code(
  p_order_id uuid,
  p_payment_id text,
  p_code text,
  p_duration_days integer default 30
)
returns table (code text, plan public.plan_tier, newly_issued boolean, buyer_email text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.code_orders;
  v_coupon_id uuid;
begin
  select * into v_order from public.code_orders where id = p_order_id for update;
  if not found then
    raise exception 'order % not found', p_order_id;
  end if;
  if v_order.status = 'refunded' then
    raise exception 'order % was refunded', p_order_id;
  end if;

  if v_order.coupon_id is not null then
    return query select v_order.code, v_order.plan, false, v_order.buyer_email;
    return;
  end if;

  insert into public.coupons (code, plan, duration_days, max_redemptions, source, note)
  values (upper(p_code), v_order.plan, p_duration_days, 1, 'purchase', 'Razorpay order ' || v_order.razorpay_order_id)
  returning id into v_coupon_id;

  update public.code_orders
  set status = 'paid',
      razorpay_payment_id = coalesce(razorpay_payment_id, p_payment_id),
      paid_at = coalesce(paid_at, now()),
      coupon_id = v_coupon_id,
      code = upper(p_code)
  where id = p_order_id;

  return query select upper(p_code), v_order.plan, true, v_order.buyer_email;
end;
$$;

-- Codes the signed-in user bought, with whether each has been used.
create or replace function public.my_purchased_codes()
returns table (
  id uuid,
  code text,
  plan public.plan_tier,
  amount_paise integer,
  currency text,
  status public.payment_status,
  paid_at timestamptz,
  redeemed boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select o.id, o.code, o.plan, o.amount_paise, o.currency, o.status, o.paid_at,
         coalesce(c.redemptions_count >= c.max_redemptions, false)
  from public.code_orders o
  left join public.coupons c on c.id = o.coupon_id
  where o.user_id = (select auth.uid()) and o.status in ('paid', 'refunded')
  order by o.created_at desc;
$$;

-- ---------------------------------------------------------------------------
-- Entitlement now considers lifetime plans
-- ---------------------------------------------------------------------------
drop function if exists public.get_entitlement(uuid);
create or replace function public.get_entitlement(p_user_id uuid)
returns table (
  plan public.plan_tier,
  is_active boolean,
  unlimited boolean,
  is_lifetime boolean,
  free_deletions_remaining integer,
  max_connections integer,
  plan_expires_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles;
  v_free_limit constant integer := 50;
  v_timed boolean;
  v_timed_plan public.plan_tier;
begin
  if (select auth.role()) <> 'service_role' and (select auth.uid()) is distinct from p_user_id then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  select * into v_profile from public.profiles where id = p_user_id;
  if not found then
    return;
  end if;

  v_timed := v_profile.plan <> 'free'
    and v_profile.plan_expires_at is not null
    and v_profile.plan_expires_at > now();
  v_timed_plan := case when v_timed then v_profile.plan else 'free'::public.plan_tier end;

  is_lifetime := v_profile.lifetime_plan is not null
    and public.plan_rank(v_profile.lifetime_plan) >= public.plan_rank(v_timed_plan);
  plan := case when is_lifetime then v_profile.lifetime_plan else v_timed_plan end;
  is_active := plan <> 'free';
  unlimited := is_active;
  free_deletions_remaining := greatest(0, v_free_limit - v_profile.free_deletions_used);
  max_connections := case when plan = 'agency' then 5 else 1 end;
  plan_expires_at := case when is_active and not is_lifetime then v_profile.plan_expires_at else null end;
  return next;
end;
$$;

revoke execute on function public.redeem_coupon(uuid, text) from public, anon, authenticated;
revoke execute on function public.issue_purchase_code(uuid, text, text, integer) from public, anon, authenticated;
revoke execute on function public.my_purchased_codes() from public, anon;
revoke execute on function public.get_entitlement(uuid) from public, anon;
revoke execute on function public.plan_rank(public.plan_tier) from public, anon, authenticated;
grant execute on function public.redeem_coupon(uuid, text) to service_role;
grant execute on function public.issue_purchase_code(uuid, text, text, integer) to service_role;
grant execute on function public.my_purchased_codes() to authenticated;
grant execute on function public.get_entitlement(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Launch code: first 100 users get a lifetime Cleanup Pass (1 account, unlimited deletions)
-- ---------------------------------------------------------------------------
insert into public.coupons (code, plan, duration_days, max_redemptions, source, note)
values ('EARLY100', 'pass', null, 100, 'launch', 'Launch offer: first 100 users, lifetime Cleanup Pass')
on conflict (code) do nothing;
