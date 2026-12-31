-- MY FINANCE : à exécuter UNE SEULE FOIS. Les anciennes tables sont déplacées dans le schéma ancien_v1.
begin;
create schema ancien_v1;
alter table public.categories set schema ancien_v1;
alter table public.charges_recurrentes set schema ancien_v1;
alter table public.transactions set schema ancien_v1;
alter table public.budgets set schema ancien_v1;
alter table public.epargnes set schema ancien_v1;
alter table public.mouvements_epargne set schema ancien_v1;
alter view public.stats_mensuelles set schema ancien_v1;
alter function public.solde_disponible() set schema ancien_v1;
alter function public.payer_charge(uuid,date,date) set schema ancien_v1;
alter function public.mouvement_epargne(uuid,text,bigint,date) set schema ancien_v1;
alter function public.supprimer_categorie(uuid,uuid) set schema ancien_v1;

-- MY FINANCE : installation complète (à coller dans SQL Editor sur un projet Supabase NEUF)

-- ===== 20260101000000_init_schema.sql =====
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

-- ===== 20260101000100_grants.sql =====
-- Droits d'accès pour les utilisateurs connectés (la sécurité par personne reste assurée par la RLS)
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant execute on functions to authenticated;

-- ===== 20260102000000_automations.sql =====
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

-- ===== 20260103000000_fix_summary.sql =====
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

-- ===== 20260104000000_exclude_from_budget.sql =====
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

-- ===== 20260105000000_savings_spend.sql =====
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

-- ===== 20260106000000_mobile_money.sql =====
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

-- ===== 20260107000000_momo_fee.sql =====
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

-- ===== 20260108000000_wallets.sql =====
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

commit;
