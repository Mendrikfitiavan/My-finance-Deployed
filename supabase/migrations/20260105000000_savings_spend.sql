-- Clôture de projet en UNE seule transaction : « savings_spend » (dépense via un projet)
-- Effet : solde disponible inchangé, épargne du projet -X, comptée comme une dépense (catégorie + budgets).

-- 1) Contraintes
alter table public.transactions drop constraint if exists tx_category;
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
  'loan_received','debt_repayment','loan_given','repayment_received'));
alter table public.transactions add constraint tx_category
  check ((type in ('income','expense','savings_spend')) = (category_id is not null));
alter table public.transactions add constraint tx_goal
  check ((type in ('savings_deposit','savings_withdrawal','savings_spend')) = (savings_goal_id is not null));

-- 2) Vues
drop view if exists public.v_summary;
create view public.v_summary with (security_invoker = true) as
select *, balance + savings + receivables - debts as net_worth from (
  select a.user_id, a.id as account_id,
    a.initial_balance + coalesce(sum(case when t.date >= a.reference_date then
      case t.type
        when 'income' then t.amount when 'savings_withdrawal' then t.amount
        when 'loan_received' then t.amount when 'repayment_received' then t.amount
        when 'savings_spend' then 0
        else -t.amount end
      else 0 end), 0) as balance,
    coalesce(sum(t.amount) filter (where t.type = 'savings_deposit'), 0)
      - coalesce(sum(t.amount) filter (where t.type in ('savings_withdrawal','savings_spend')), 0) as savings,
    coalesce(sum(t.amount) filter (where t.type = 'loan_received'), 0)
      - coalesce(sum(t.amount) filter (where t.type = 'debt_repayment'), 0) as debts,
    coalesce(sum(t.amount) filter (where t.type = 'loan_given'), 0)
      - coalesce(sum(t.amount) filter (where t.type = 'repayment_received'), 0) as receivables
  from public.financial_accounts a
  left join public.transactions t on t.account_id = a.id
  group by a.id, a.user_id, a.initial_balance
) x;
grant select on public.v_summary to authenticated;

drop view if exists public.v_savings_goals;
create view public.v_savings_goals with (security_invoker = true) as
select g.*, coalesce(sum(case t.type when 'savings_deposit' then t.amount
  when 'savings_withdrawal' then -t.amount when 'savings_spend' then -t.amount end), 0) as saved
from public.savings_goals g left join public.transactions t on t.savings_goal_id = g.id
group by g.id;
grant select on public.v_savings_goals to authenticated;

create or replace view public.v_monthly_stats with (security_invoker = true) as
select user_id, date_trunc('month', date)::date as month,
  coalesce(sum(amount) filter (where type = 'income'), 0) as income,
  coalesce(sum(amount) filter (where type in ('expense','savings_spend')), 0) as expense
from public.transactions where type in ('income','expense','savings_spend')
group by user_id, date_trunc('month', date);

create or replace view public.v_budget_status with (security_invoker = true) as
select b.*, s.spent, b.amount - s.spent as remaining,
  round(s.spent / b.amount * 100, 1) as pct_used
from public.budgets b
cross join lateral (
  select coalesce(sum(t.amount), 0) as spent from public.transactions t
  where t.type in ('expense','savings_spend') and not t.exclude_from_budget
    and t.date between coalesce(b.period_start, date_trunc('month', current_date)::date)
                   and coalesce(b.period_end, (date_trunc('month', current_date) + interval '1 month - 1 day')::date)
    and (b.category_id is null or t.category_id = b.category_id)
    and t.user_id = b.user_id
) s;

-- 3) Anciennes clôtures (retrait + dépense) -> une seule transaction « savings_spend »
--    (une seule instruction, sans table temporaire)
with pairs as (
  select distinct on (w.id) w.id as wd_id, e.id as exp_id, g.id as goal_id
  from public.savings_goals g
  join public.transactions w on w.savings_goal_id = g.id and w.type = 'savings_withdrawal'
    and w.description = 'Clôture : ' || g.name
  join public.transactions e on e.type = 'expense' and e.description = 'Projet réalisé : ' || g.name
    and e.date = w.date and e.amount = w.amount and e.user_id = w.user_id
  where g.status = 'archived'
),
conv as (
  update public.transactions t set type = 'savings_spend', savings_goal_id = p.goal_id
  from pairs p where t.id = p.exp_id
  returning t.id
)
delete from public.transactions where id in (select wd_id from pairs);
