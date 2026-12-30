# MY FINANCE — mise en ligne
1. Supabase : créez un projet, puis exécutez `supabase/schema.sql` dans SQL Editor.
2. Supabase > Authentication : laissez l'inscription par e-mail et « Confirm email » activés. Dans URL Configuration, mettez `https://VOTRE-COMPTE.github.io/NOM-DU-DEPOT/` en Site URL et en Redirect URL.
3. GitHub : créez un dépôt et déposez tout le contenu de ce dossier, y compris `.github` (dossier caché).
4. Settings > Secrets and variables > Actions : ajoutez VITE_SUPABASE_URL et VITE_SUPABASE_PUBLISHABLE_KEY (jamais la clé secrète).
5. Settings > Pages > Source : GitHub Actions. Puis onglet Actions : relancez « Publier ».

Pour des e-mails envoyés à tous les utilisateurs, configurez un SMTP dans Supabase.
