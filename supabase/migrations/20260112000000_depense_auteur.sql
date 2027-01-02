-- Une dépense est au nom du compte connecté, sauf si elle est marquée commune (pour = null)
alter table public.transactions alter column pour set default auth.uid();
