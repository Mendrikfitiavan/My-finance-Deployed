-- MY FINANCE : schéma initial (montants en Ariary, numeric)
-- Source de vérité unique : la table transactions.

create extension if not exists pgcrypto;

-- ========== TABLES ==========
create table public.financial_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null default 'Compte principal',
  initial_balance numeric(16,2) not null default 0,
  reference_date date not null default current_date,
  currency text not null default 'MGA',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id)
);

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('income','expense')),
  color text not null default '#9CA3AF',
  icon text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, kind, name)
);

create table public.savings_goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  target_amount numeric(16,2) not null check (target_amount > 0),
  deadline date,
  description text,
  status text not null default 'active' check (status in ('active','archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.debts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  person_name text not null,
  kind text not null check (kind in ('debt','receivable')),
  initial_amount numeric(16,2) not null check (initial_amount > 0),
  debt_date date not null default current_date,
  due_date date,
  description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.recurring_expenses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  amount numeric(16,2) not null check (amount > 0),
  category_id uuid not null references public.categories(id),
  frequency text not null check (frequency in ('weekly','monthly','quarterly','yearly')),
  next_due date not null,
  description text,
  status text not null default 'active' check (status in ('active','paused')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  account_id uuid not null references public.financial_accounts(id) on delete cascade,
  type text not null check (type in ('income','expense','savings_deposit','savings_withdrawal',
    'loan_received','debt_repayment','loan_given','repayment_received')),
  amount numeric(16,2) not null check (amount > 0),
  date date not null default current_date,
  category_id uuid references public.categories(id),
  description text,
  payment_method text,
  comment text,
  savings_goal_id uuid references public.savings_goals(id) on delete restrict,
  debt_id uuid references public.debts(id) on delete restrict,
  recurring_id uuid references public.recurring_expenses(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tx_category check ((type in ('income','expense')) = (category_id is not null)),
  constraint tx_goal check ((type in ('savings_deposit','savings_withdrawal')) = (savings_goal_id is not null)),
  constraint tx_debt check ((type in ('loan_received','debt_repayment','loan_given','repayment_received')) = (debt_id is not null))
);

create table public.budgets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  category_id uuid references public.categories(id) on delete cascade, -- null = budget global
  amount numeric(16,2) not null check (amount > 0),
  period_start date not null,
  period_end date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (period_end >= period_start)
);

create table public.planned_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  type text not null check (type in ('income','expense')),
  amount numeric(16,2) not null check (amount > 0),
  planned_date date not null,
  category_id uuid references public.categories(id),
  description text,
  status text not null default 'planned' check (status in ('planned','done','cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ========== INDEX ==========
create index on public.transactions (user_id, date desc);
create index on public.transactions (user_id, type);
create index on public.transactions (category_id);
create index on public.transactions (savings_goal_id);
create index on public.transactions (debt_id);
create index on public.budgets (user_id, period_start, period_end);
create index on public.recurring_expenses (user_id, next_due);
create index on public.planned_transactions (user_id, planned_date);

-- ========== TRIGGERS ==========
create function public.set_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

create function public.check_tx_debt_kind() returns trigger language plpgsql as $$
declare k text;
begin
  if new.debt_id is not null then
    select kind into k from public.debts where id = new.debt_id;
    if new.type in ('loan_received','debt_repayment') and k <> 'debt' then
      raise exception 'Cette transaction doit être liée à une dette';
    elsif new.type in ('loan_given','repayment_received') and k <> 'receivable' then
      raise exception 'Cette transaction doit être liée à une créance';
    end if;
  end if;
  return new;
end $$;
create trigger trg_tx_debt_kind before insert or update on public.transactions
  for each row execute function public.check_tx_debt_kind();

-- ========== RLS (utilisateur unique) + updated_at ==========
do $$
declare t text;
begin
  foreach t in array array['financial_accounts','categories','savings_goals','debts',
    'recurring_expenses','transactions','budgets','planned_transactions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy own_rows on public.%I for all to authenticated
      using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
    execute format('create trigger trg_%s_updated before update on public.%I
      for each row execute function public.set_updated_at()', t, t);
  end loop;
end $$;

-- ========== VUES DE CALCUL (respectent la RLS) ==========
create view public.v_summary with (security_invoker = true) as
select *, balance + savings + receivables - debts as net_worth from (
  select a.user_id, a.id as account_id,
    a.initial_balance + coalesce(sum(case t.type
      when 'income' then t.amount when 'savings_withdrawal' then t.amount
      when 'loan_received' then t.amount when 'repayment_received' then t.amount
      else -t.amount end), 0) as balance,
    coalesce(sum(t.amount) filter (where t.type = 'savings_deposit'), 0)
      - coalesce(sum(t.amount) filter (where t.type = 'savings_withdrawal'), 0) as savings,
    coalesce(sum(t.amount) filter (where t.type = 'loan_received'), 0)
      - coalesce(sum(t.amount) filter (where t.type = 'debt_repayment'), 0) as debts,
    coalesce(sum(t.amount) filter (where t.type = 'loan_given'), 0)
      - coalesce(sum(t.amount) filter (where t.type = 'repayment_received'), 0) as receivables
  from public.financial_accounts a
  left join public.transactions t on t.account_id = a.id and t.date >= a.reference_date
  group by a.id, a.user_id, a.initial_balance
) x;

-- Statistiques de consommation : uniquement revenus et dépenses ordinaires
create view public.v_monthly_stats with (security_invoker = true) as
select user_id, date_trunc('month', date)::date as month,
  coalesce(sum(amount) filter (where type = 'income'), 0) as income,
  coalesce(sum(amount) filter (where type = 'expense'), 0) as expense
from public.transactions where type in ('income','expense')
group by user_id, date_trunc('month', date);

create view public.v_savings_goals with (security_invoker = true) as
select g.*, coalesce(sum(case t.type when 'savings_deposit' then t.amount
  when 'savings_withdrawal' then -t.amount end), 0) as saved
from public.savings_goals g left join public.transactions t on t.savings_goal_id = g.id
group by g.id;

create view public.v_debts with (security_invoker = true) as
select d.*,
  coalesce(sum(t.amount) filter (where t.type in ('debt_repayment','repayment_received')), 0) as paid,
  d.initial_amount - coalesce(sum(t.amount) filter (where t.type in ('debt_repayment','repayment_received')), 0) as remaining,
  case when d.initial_amount - coalesce(sum(t.amount) filter (where t.type in ('debt_repayment','repayment_received')), 0) <= 0
    then 'closed' else 'open' end as status
from public.debts d left join public.transactions t on t.debt_id = d.id
group by d.id;

create view public.v_budget_status with (security_invoker = true) as
select b.*, s.spent, b.amount - s.spent as remaining,
  round(s.spent / b.amount * 100, 1) as pct_used
from public.budgets b
cross join lateral (
  select coalesce(sum(t.amount), 0) as spent from public.transactions t
  where t.type = 'expense' and t.date between b.period_start and b.period_end
    and (b.category_id is null or t.category_id = b.category_id)
    and t.user_id = b.user_id
) s;

-- ========== FONCTIONS ATOMIQUES ==========
-- Premier lancement : solde initial + catégories par défaut
create function public.seed_default_data(p_balance numeric, p_date date)
returns uuid language plpgsql set search_path = public as $$
declare v_id uuid;
begin
  insert into financial_accounts (initial_balance, reference_date) values (p_balance, p_date)
  on conflict (user_id) do update set initial_balance = excluded.initial_balance,
    reference_date = excluded.reference_date
  returning id into v_id;
  insert into categories (name, kind, color)
  select n, 'income', '#34D399' from unnest(array['Salaire','Activité secondaire','Prime','Vente','Cadeaux reçus','Autres revenus']) n
  on conflict do nothing;
  insert into categories (name, kind, color)
  select n, 'expense', '#F87171' from unnest(array['Logement','Alimentation','Transport','Santé','Téléphone et Internet','Électricité et eau','Loisirs','Shopping','Éducation','Abonnements','Autres dépenses']) n
  on conflict do nothing;
  return v_id;
end $$;

-- Création d'une dette/créance + transaction initiale (sans double comptage)
create function public.create_debt(p_person text, p_kind text, p_amount numeric,
  p_date date default current_date, p_due date default null, p_desc text default null)
returns uuid language plpgsql set search_path = public as $$
declare v_acc uuid; v_id uuid;
begin
  select id into v_acc from financial_accounts limit 1;
  if v_acc is null then raise exception 'Compte principal introuvable'; end if;
  insert into debts (person_name, kind, initial_amount, debt_date, due_date, description)
  values (p_person, p_kind, p_amount, p_date, p_due, p_desc) returning id into v_id;
  insert into transactions (account_id, type, amount, date, description, debt_id)
  values (v_acc, case when p_kind = 'debt' then 'loan_received' else 'loan_given' end,
    p_amount, p_date, coalesce(p_desc, p_person), v_id);
  return v_id;
end $$;

-- Validation manuelle d'une charge récurrente : dépense + prochaine échéance
create function public.validate_recurring_payment(p_id uuid, p_paid_on date default current_date)
returns uuid language plpgsql set search_path = public as $$
declare r recurring_expenses; v_acc uuid; v_tx uuid;
begin
  select * into r from recurring_expenses where id = p_id and status = 'active' for update;
  if not found then raise exception 'Charge récurrente introuvable ou en pause'; end if;
  select id into v_acc from financial_accounts limit 1;
  insert into transactions (account_id, type, amount, date, category_id, description, recurring_id)
  values (v_acc, 'expense', r.amount, p_paid_on, r.category_id, r.name, r.id) returning id into v_tx;
  update recurring_expenses set next_due = case frequency
    when 'weekly' then next_due + interval '7 days'
    when 'monthly' then next_due + interval '1 month'
    when 'quarterly' then next_due + interval '3 months'
    else next_due + interval '1 year' end
  where id = r.id;
  return v_tx;
end $$;
