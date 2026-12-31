-- MY FINANCE : plusieurs personnes (données séparées) et portefeuilles personnalisables

-- 1) Table des portefeuilles (chaque personne crée les siens)
create table if not exists public.wallets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  icon text,
  kind text not null default 'mobile_money' check (kind in ('mobile_money','bank','cash','other')),
  position integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, name)
);
alter table public.wallets enable row level security;
drop policy if exists own_rows on public.wallets;
create policy own_rows on public.wallets for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop trigger if exists trg_wallets_updated on public.wallets;
create trigger trg_wallets_updated before update on public.wallets
  for each row execute function public.set_updated_at();
grant select, insert, update, delete on public.wallets to authenticated;

-- 2) Conversion des anciens portefeuilles fixes (orange / yas) vers la nouvelle table
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public'
      and table_name = 'transactions' and column_name = 'momo_wallet' and data_type = 'text') then
    drop view if exists public.v_momo_wallets;
    alter table public.transactions drop constraint if exists tx_momo;
    insert into public.wallets (user_id, name, icon, kind, position)
    select u.user_id, w.name, w.icon, 'mobile_money', w.pos
    from (select distinct user_id from public.transactions where momo_wallet is not null) u
    cross join (values ('Orange', '🟠', 0), ('Yas', '🟡', 1)) as w(name, icon, pos)
    on conflict (user_id, name) do nothing;
    alter table public.transactions add column wallet_id uuid references public.wallets(id);
    update public.transactions t set wallet_id = w.id
      from public.wallets w
      where t.momo_wallet is not null and w.user_id = t.user_id and lower(w.name) = t.momo_wallet;
    alter table public.transactions drop column momo_wallet;
    alter table public.transactions rename column wallet_id to momo_wallet;
  end if;
end $$;

alter table public.transactions drop constraint if exists tx_momo;
alter table public.transactions add constraint tx_momo
  check ((type in ('momo_deposit','momo_topup','momo_withdrawal')) = (momo_wallet is not null));

create or replace view public.v_momo_wallets with (security_invoker = true) as
select user_id, momo_wallet,
  sum(case type when 'momo_withdrawal' then -(amount + fee) else amount end) as balance
from public.transactions where momo_wallet is not null
group by user_id, momo_wallet;
grant select on public.v_momo_wallets to authenticated;
