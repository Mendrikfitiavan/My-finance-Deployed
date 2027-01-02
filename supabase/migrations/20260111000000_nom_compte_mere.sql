create or replace function public.set_nom_parent(p_nom text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or my_caisse() <> auth.uid() or coalesce(auth.jwt() -> 'app_metadata' ->> 'enfant_de', '') <> ''
    then raise exception 'Réservé au compte mère'; end if;
  insert into caisse_members values (auth.uid(), auth.uid(), trim(p_nom))
    on conflict (member_id) do update set prenom = excluded.prenom;
end $$;
revoke execute on function public.set_nom_parent(text) from public, anon;
grant execute on function public.set_nom_parent(text) to authenticated;
