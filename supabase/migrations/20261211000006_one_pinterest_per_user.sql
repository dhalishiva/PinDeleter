-- A Pinterest account can be connected to only one PinDeleter account at a time.
-- (Stops the free limit / launch codes being multiplied by connecting the same Pinterest
-- account from several PinDeleter sign-ups.) Revoked connections don't count, so a user can
-- disconnect in one PinDeleter account and connect in another.

-- Resolve existing duplicates: keep the most recently connected, revoke the rest.
with ranked as (
  select id,
         row_number() over (partition by pinterest_user_id order by created_at desc) as rn
  from public.pinterest_connections
  where status <> 'revoked'
)
update public.pinterest_connections c
set status = 'revoked',
    access_token_enc = null,
    refresh_token_enc = null,
    last_error = 'Disconnected: this Pinterest account was connected to another PinDeleter account.'
from ranked r
where c.id = r.id and r.rn > 1;

create unique index if not exists pinterest_connections_one_owner
  on public.pinterest_connections (pinterest_user_id)
  where status <> 'revoked';
