-- Permet d'exclure une dépense des budgets (ex. clôture de projet non déduite du budget « Projets »)
alter table public.transactions add column if not exists exclude_from_budget boolean not null default false;

create or replace view public.v_budget_status with (security_invoker = true) as
select b.*, s.spent, b.amount - s.spent as remaining,
  round(s.spent / b.amount * 100, 1) as pct_used
from public.budgets b
cross join lateral (
  select coalesce(sum(t.amount), 0) as spent from public.transactions t
  where t.type = 'expense' and not t.exclude_from_budget
    and t.date between coalesce(b.period_start, date_trunc('month', current_date)::date)
                   and coalesce(b.period_end, (date_trunc('month', current_date) + interval '1 month - 1 day')::date)
    and (b.category_id is null or t.category_id = b.category_id)
    and t.user_id = b.user_id
) s;
