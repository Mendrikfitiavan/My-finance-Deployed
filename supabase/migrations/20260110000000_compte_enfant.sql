-- À exécuter après 20260109000000_caisse_partagee.sql : les invitations par code sont supprimées.
begin;
drop function public.create_invite(text);
drop function public.join_caisse(text, text);
drop function public.leave_caisse();
drop table public.caisse_invites;
commit;
