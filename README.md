# MY FINANCE

Application web de finances personnelles (Ariary), multi-utilisateurs, installable (PWA) et utilisable hors ligne.
Stack : React + TypeScript + Vite + Tailwind CSS 4 + Recharts + Supabase (PostgreSQL, Auth, RLS) + Vercel.

## Structure
- `src/App.tsx` : toute l'application (écrans, calculs, mode hors ligne)
- `src/index.css` : thème (palette bleu nuit / bronze / crème), animations
- `src/lib/supabase.ts` : connexion à Supabase
- `public/` : icônes, manifeste PWA, `sw.js` (cache hors ligne)
- `supabase/migrations/` : base de données, dans l'ordre (tables, sécurité RLS, vues de calcul, fonctions)
- `supabase/install_complet.sql` : toutes les migrations en un seul script (projet Supabase neuf)

## Lancer en local
1. `npm install`
2. Copier `.env.example` en `.env.local` et renseigner `VITE_SUPABASE_URL` et `VITE_SUPABASE_PUBLISHABLE_KEY` (Supabase > Project Settings > API)
3. `npm run dev`

## Nouveau projet Supabase
1. SQL Editor > New query : coller `supabase/install_complet.sql` puis Run
2. Authentication > Sign In / Providers > Email : désactiver « Allow new users to sign up »
3. Authentication > Users > Add user (e-mail + mot de passe, cocher « Auto Confirm User ») pour chaque personne

## Déploiement (Vercel)
1. Importer le dépôt GitHub dans Vercel
2. Variables d'environnement : `VITE_SUPABASE_URL` et `VITE_SUPABASE_PUBLISHABLE_KEY`
3. Chaque `git push` sur `main` redéploie le site

## Sécurité
- Ne jamais mettre la clé `service_role` ni le mot de passe de la base dans le code ou sur GitHub
- Chaque table privée est protégée par RLS (`user_id = auth.uid()`) : chaque personne ne voit que ses données
