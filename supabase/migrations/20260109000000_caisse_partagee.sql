-- Caisse partagée (couple). Aucune donnée existante n'est modifiée ni supprimée.
begin;
create table public.caisse_members (
  member_id uuid primary key references auth.users(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  prenom text not null check (length(trim(prenom)) between 1 and 30)
);
create table public.caisse_invites (
  code text primary key,
  owner_id uuid not null unique references auth.users(id) on delete cascade,
  expires_at timestamptz not null default now() + interval '24 hours'
);

create function public.my_caisse() returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce((select owner_id from caisse_members where member_id = auth.uid()), auth.uid())
$$;

alter table public.caisse_members enable row level security;
alter table public.caisse_invites enable row level security;
create policy lire on public.caisse_members for select to authenticated using (owner_id = public.my_caisse());
revoke all on public.caisse_members, public.caisse_invites from anon, authenticated;
grant select on public.caisse_members to authenticated;

-- Toutes les données appartiennent désormais à la caisse
do $$ declare t text; begin
  for t in select tablename from pg_policies where schemaname = 'public' and policyname = 'own_rows' loop
    execute format('alter policy own_rows on public.%I using (user_id = public.my_caisse()) with check (user_id = public.my_caisse())', t);
    execute format('alter table public.%I alter column user_id set default public.my_caisse()', t);
  end loop;
end $$;

-- Auteur et bénéficiaire (pour = null : dépense commune)
alter table public.transactions add column author_id uuid, add column pour uuid;
alter table public.transactions alter column author_id set default auth.uid();

create function public.create_invite(p_prenom text) returns text
language plpgsql security definer set search_path = public as $$
declare c text := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
begin
  if auth.uid() is null or my_caisse() <> auth.uid() then raise exception 'Seul le créateur de la caisse peut inviter'; end if;
  insert into caisse_members values (auth.uid(), auth.uid(), p_prenom)
    on conflict (member_id) do update set prenom = excluded.prenom;
  delete from caisse_invites where owner_id = auth.uid();
  insert into caisse_invites (code, owner_id) values (c, auth.uid());
  return c;
end $$;

create function public.join_caisse(p_code text, p_prenom text) returns void
language plpgsql security definer set search_path = public as $$
declare o uuid;
begin
  select owner_id into o from caisse_invites where code = upper(trim(p_code)) and expires_at > now() for update;
  if auth.uid() is null or o is null or o = auth.uid() then raise exception 'Code invalide ou expiré'; end if;
  if my_caisse() <> auth.uid() or exists (select 1 from caisse_members where owner_id = auth.uid() and member_id <> auth.uid())
    then raise exception 'Quittez d’abord votre caisse partagée actuelle'; end if;
  if (select count(*) from caisse_members where owner_id = o) >= 2 then raise exception 'Cette caisse est complète'; end if;
  insert into caisse_members values (auth.uid(), o, p_prenom)
    on conflict (member_id) do update set owner_id = o, prenom = excluded.prenom;
  delete from caisse_invites where owner_id = o;
end $$;

create function public.leave_caisse() returns void
language sql security definer set search_path = public as $$
  delete from caisse_invites where owner_id = auth.uid();
  delete from caisse_members where member_id = auth.uid() or owner_id = auth.uid();
$$;

revoke execute on function public.create_invite(text), public.join_caisse(text, text), public.leave_caisse() from public, anon;
grant execute on function public.create_invite(text), public.join_caisse(text, text), public.leave_caisse() to authenticated;
commit;
