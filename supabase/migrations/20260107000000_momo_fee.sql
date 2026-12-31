-- Mobile Money : frais de retrait (les dépôts sont gratuits)
-- Un retrait de X avec F de frais : solde disponible +X, portefeuille -(X+F).
alter table public.transactions add column if not exists fee numeric(16,2) not null default 0 check (fee >= 0);
alter table public.transactions drop constraint if exists tx_fee;
alter table public.transactions add constraint tx_fee check (fee = 0 or type = 'momo_withdrawal');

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
      - coalesce(sum(t.amount + t.fee) filter (where t.type = 'momo_withdrawal'), 0) as momo,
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
  sum(case type when 'momo_withdrawal' then -(amount + fee) else amount end) as balance
from public.transactions where momo_wallet is not null
group by user_id, momo_wallet;
grant select on public.v_momo_wallets to authenticated;
