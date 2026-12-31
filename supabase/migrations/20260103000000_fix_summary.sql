-- Correction des totaux : épargne, dettes et créances comptent TOUTES les opérations
-- (même datées avant la date du solde initial). Seul le solde disponible dépend de cette date.
drop view if exists public.v_summary;
create view public.v_summary with (security_invoker = true) as
select *, balance + savings + receivables - debts as net_worth from (
  select a.user_id, a.id as account_id,
    a.initial_balance + coalesce(sum(case when t.date >= a.reference_date then
      case t.type
        when 'income' then t.amount when 'savings_withdrawal' then t.amount
        when 'loan_received' then t.amount when 'repayment_received' then t.amount
        else -t.amount end
      else 0 end), 0) as balance,
    coalesce(sum(t.amount) filter (where t.type = 'savings_deposit'), 0)
      - coalesce(sum(t.amount) filter (where t.type = 'savings_withdrawal'), 0) as savings,
    coalesce(sum(t.amount) filter (where t.type = 'loan_received'), 0)
      - coalesce(sum(t.amount) filter (where t.type = 'debt_repayment'), 0) as debts,
    coalesce(sum(t.amount) filter (where t.type = 'loan_given'), 0)
      - coalesce(sum(t.amount) filter (where t.type = 'repayment_received'), 0) as receivables
  from public.financial_accounts a
  left join public.transactions t on t.account_id = a.id
  group by a.id, a.user_id, a.initial_balance
) x;
grant select on public.v_summary to authenticated;
