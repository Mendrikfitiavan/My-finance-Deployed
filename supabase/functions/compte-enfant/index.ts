import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const rep = (body: unknown, status = 200) => Response.json(body, { status, headers: cors });

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  const admin = createClient(Deno.env.get("SUPABASE_URL")!,
    keys ? JSON.parse(keys).default : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const token = req.headers.get("Authorization")?.replace("Bearer ", "") ?? "";
  const { data: { user } } = await admin.auth.getUser(token);
  if (!user) return rep({ error: "Session expirée, reconnectez-vous." }, 401);

  const { data: moi, error: e0 } = await admin.from("caisse_members").select("owner_id").eq("member_id", user.id).maybeSingle();
  if (e0) return rep({ error: e0.message }, 500);
  if (user.app_metadata.enfant_de || (moi && moi.owner_id !== user.id))
    return rep({ error: "Un compte enfant ne peut pas partager l’accès." }, 403);

  const b = await req.json().catch(() => ({}));

  if (b.action === "supprimer") {
    const { data: m } = await admin.from("caisse_members").select("member_id")
      .eq("member_id", b.id).eq("owner_id", user.id).neq("member_id", user.id).maybeSingle();
    if (!m) return rep({ error: "Compte introuvable." }, 404);
    await admin.from("transactions").update({ pour: null }).eq("user_id", user.id).eq("pour", b.id);
    const { data: cible } = await admin.auth.admin.getUserById(b.id);
    // Seuls les comptes créés ici sont supprimés ; les autres sont simplement détachés
    const { error } = cible.user?.app_metadata.enfant_de === user.id
      ? await admin.auth.admin.deleteUser(b.id)
      : await admin.from("caisse_members").delete().eq("member_id", b.id);
    return error ? rep({ error: error.message }, 400) : rep({ ok: true });
  }

  if (b.action === "modifier") {
    const nom = String(b.prenom ?? "").trim(), mail = String(b.email ?? "").trim(), mdp = String(b.password ?? "");
    if (!nom || nom.length > 30 || (mdp && mdp.length < 8)) return rep({ error: "Prénom requis ; mot de passe de 8 caractères minimum." }, 400);
    const { data: m } = await admin.from("caisse_members").select("member_id")
      .eq("member_id", b.id).eq("owner_id", user.id).neq("member_id", user.id).maybeSingle();
    if (!m) return rep({ error: "Compte introuvable." }, 404);
    if (mail || mdp) {
      const { data: c } = await admin.auth.admin.getUserById(b.id);
      if (c.user?.app_metadata.enfant_de !== user.id) return rep({ error: "Seul le prénom de ce compte peut être modifié." }, 403);
      const { error } = await admin.auth.admin.updateUserById(b.id, { ...(mail ? { email: mail, email_confirm: true } : {}), ...(mdp ? { password: mdp } : {}) });
      if (error) return rep({ error: error.message }, 400);
    }
    const { error } = await admin.from("caisse_members").update({ prenom: nom }).eq("member_id", b.id);
    return error ? rep({ error: error.message }, 400) : rep({ ok: true });
  }

  const prenom = String(b.prenom ?? "").trim(), parent = String(b.parent ?? "").trim();
  const email = String(b.email ?? "").trim(), password = String(b.password ?? "");
  if (!prenom || prenom.length > 30 || parent.length > 30 || !email || password.length < 8)
    return rep({ error: "Prénom, e-mail et mot de passe (8 caractères minimum) requis." }, 400);
  const { count } = await admin.from("caisse_members").select("*", { count: "exact", head: true })
    .eq("owner_id", user.id).neq("member_id", user.id);
  if ((count ?? 0) >= 3) return rep({ error: "Maximum 3 comptes enfants." }, 400);

  if (!moi) {
    if (!parent) return rep({ error: "Indiquez votre prénom." }, 400);
    const { error } = await admin.from("caisse_members").insert({ member_id: user.id, owner_id: user.id, prenom: parent });
    if (error) return rep({ error: error.message }, 400);
  }
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, app_metadata: { enfant_de: user.id } });
  if (error) return rep({ error: error.message }, 400);
  const { error: e2 } = await admin.from("caisse_members").insert({ member_id: data.user.id, owner_id: user.id, prenom });
  if (e2) { await admin.auth.admin.deleteUser(data.user.id); return rep({ error: e2.message }, 400); }
  return rep({ ok: true });
});
