-- MY FINANCE : Mobile Money (portefeuilles Orange et Yas)
-- momo_deposit    : dépôt depuis mon cash      -> solde disponible -X, portefeuille +X
-- momo_topup      : ajout SANS toucher au cash -> solde disponible inchangé, portefeuille +X
-- momo_withdrawal : retrait vers mon cash      -> solde disponible +X, portefeuille -X

alter table public.transactions add column if not exists momo_wallet text
  check (momo_wallet in ('orange','yas'));

alter table public.transactions drop constraint if exists tx_momo;
do $$
declare c text;
begin
  for c in select conname from pg_constraint
    where conrelid = 'public.transactions'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) like '%savings_deposit%' loop
    execute format('alter table public.transactions drop constraint %I', c);
  end loop;
end $$;
alter table public.transactions add constraint transactions_type_check check (type in (
  'income','expense','savings_deposit','savings_withdrawal','savings_spend',
  'momo_deposit','momo_topup','momo_withdrawal',
  'loan_received','debt_repayment','loan_given','repayment_received'));
alter table public.transactions add constraint tx_goal
  check ((type in ('savings_deposit','savings_withdrawal','savings_spend')) = (savings_goal_id is not null));
alter table public.transactions add constraint tx_momo
  check ((type in ('momo_deposit','momo_topup','momo_withdrawal')) = (momo_wallet is not null));

drop view if exists public.v_summary;
create view public.v_summary with (security_invoker = true) as
select *, balance + savings + momo + receivables - debts as net_worth from (
  select a.user_id, a.id as account_id,
    a.initial_balance + coalesce(sum(case when t.date >= a.reference_date then
      case t.type
        when 'income' then t.amount when 'savings_withdrawal' then t.amount
        when 'loan_received' then t.amount when 'repayment_received' then t.amount
        when 'momo_withdrawal' then t.amount
        when 'savings_spend' then 0 when 'momo_topup' then 0
        else -t.amount end
      else 0 end), 0) as balance,
    coalesce(sum(t.amount) filter (where t.type = 'savings_deposit'), 0)
      - coalesce(sum(t.amount) filter (where t.type in ('savings_withdrawal','savings_spend')), 0) as savings,
    coalesce(sum(t.amount) filter (where t.type in ('momo_deposit','momo_topup')), 0)
      - coalesce(sum(t.amount) filter (where t.type = 'momo_withdrawal'), 0) as momo,
    coalesce(sum(t.amount) filter (where t.type = 'loan_received'), 0)
      - coalesce(sum(t.amount) filter (where t.type = 'debt_repayment'), 0) as debts,
    coalesce(sum(t.amount) filter (where t.type = 'loan_given'), 0)
      - coalesce(sum(t.amount) filter (where t.type = 'repayment_received'), 0) as receivables
  from public.financial_accounts a
  left join public.transactions t on t.account_id = a.id
  group by a.id, a.user_id, a.initial_balance
) x;
grant select on public.v_summary to authenticated;

create or replace view public.v_momo_wallets with (security_invoker = true) as
select user_id, momo_wallet,
  sum(case type when 'momo_withdrawal' then -amount else amount end) as balance
from public.transactions where momo_wallet is not null
group by user_id, momo_wallet;
grant select on public.v_momo_wallets to authenticated;
