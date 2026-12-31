-- MY FINANCE : mise à jour 2 (dépôts auto, abonnements auto, budgets mensuels)

-- 1) Projets : dépôt automatique à chaque salaire
alter table public.savings_goals
  add column if not exists auto_deposit boolean not null default false,
  add column if not exists auto_mode text not null default 'fixed' check (auto_mode in ('fixed','percent')),
  add column if not exists auto_value numeric(16,2) not null default 0 check (auto_value >= 0);

drop view if exists public.v_savings_goals;
create view public.v_savings_goals with (security_invoker = true) as
select g.*, coalesce(sum(case t.type when 'savings_deposit' then t.amount
  when 'savings_withdrawal' then -t.amount end), 0) as saved
from public.savings_goals g left join public.transactions t on t.savings_goal_id = g.id
group by g.id;
grant select on public.v_savings_goals to authenticated;

create or replace function public.auto_deposit_on_salary() returns trigger
language plpgsql set search_path = public as $$
declare g record; v_amt numeric; v_saved numeric; v_cat text;
begin
  if new.type <> 'income' or new.category_id is null then return new; end if;
  select name into v_cat from categories where id = new.category_id;
  if v_cat is distinct from 'Salaire' then return new; end if;
  for g in select * from savings_goals where status = 'active' and auto_deposit and auto_value > 0 order by created_at loop
    select coalesce(sum(case type when 'savings_deposit' then amount else -amount end), 0)
      into v_saved from transactions where savings_goal_id = g.id;
    if v_saved >= g.target_amount then continue; end if;
    v_amt := case when g.auto_mode = 'percent' then round(new.amount * g.auto_value / 100) else g.auto_value end;
    v_amt := least(v_amt, g.target_amount - v_saved);
    if v_amt > 0 then
      insert into transactions (user_id, account_id, type, amount, date, description, savings_goal_id)
      values (new.user_id, new.account_id, 'savings_deposit', v_amt, new.date, 'Dépôt auto : ' || g.name, g.id);
    end if;
  end loop;
  return new;
end $$;
drop trigger if exists trg_auto_deposit on public.transactions;
create trigger trg_auto_deposit after insert on public.transactions
  for each row execute function public.auto_deposit_on_salary();

-- 2) Abonnements : paiement automatique
alter table public.recurring_expenses add column if not exists auto_pay boolean not null default false;

create or replace function public.process_due_subscriptions() returns integer
language plpgsql set search_path = public as $$
declare r recurring_expenses; v_acc uuid; n integer := 0; i integer;
begin
  select id into v_acc from financial_accounts limit 1;
  if v_acc is null then return 0; end if;
  for r in select * from recurring_expenses
    where status = 'active' and auto_pay and next_due <= current_date order by next_due for update loop
    i := 0;
    while r.next_due <= current_date and i < 60 loop
      insert into transactions (account_id, type, amount, date, category_id, description, recurring_id)
      values (v_acc, 'expense', r.amount, r.next_due, r.category_id, r.name, r.id);
      r.next_due := case r.frequency
        when 'weekly' then r.next_due + 7
        when 'monthly' then (r.next_due + interval '1 month')::date
        when 'quarterly' then (r.next_due + interval '3 months')::date
        else (r.next_due + interval '1 year')::date end;
      n := n + 1; i := i + 1;
    end loop;
    update recurring_expenses set next_due = r.next_due where id = r.id;
  end loop;
  return n;
end $$;
grant execute on function public.process_due_subscriptions() to authenticated;

-- 3) Budgets mensuels récurrents (une limite par catégorie + un budget global)
alter table public.budgets alter column period_start drop not null, alter column period_end drop not null;
create unique index if not exists budgets_one_per_category on public.budgets
  (user_id, coalesce(category_id, '00000000-0000-0000-0000-000000000000'::uuid));
