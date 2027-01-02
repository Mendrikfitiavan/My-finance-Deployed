import { useEffect, useState } from "react";
import { supabase } from "./lib/supabase";

export type Membre = { member_id: string; owner_id: string; prenom: string };
type T = { id: string; type: string; amount: number; date: string; pour?: string | null; author_id?: string | null };

let cache: Promise<Membre[]> | null = null;
const lire = () => (cache ??= Promise.resolve(supabase.from("caisse_members").select("*").order("prenom"))
  .then(r => { if (r.error) cache = null; return (r.data ?? []) as Membre[]; }));
export function useMembres() {
  const [m, set] = useState<Membre[]>([]);
  useEffect(() => { lire().then(set); }, []);
  return m;
}

export function PourSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const m = useMembres();
  if (m.length < 2) return null;
  return (
    <select aria-label="Dépense pour" className="pill rounded-lg px-2 py-1 text-sm" value={value} onChange={e => onChange(e.target.value)}>
      <option value="">Commun</option>
      {m.map(x => <option key={x.member_id} value={x.member_id}>{x.prenom}</option>)}
    </select>
  );
}

export function TxPour({ t, modifiable = false }: { t: T; modifiable?: boolean }) {
  const m = useMembres();
  const [v, set] = useState(t.pour ?? "");
  useEffect(() => set(t.pour ?? ""), [t.id, t.pour]);
  if (m.length < 2) return null;
  const auteur = m.find(x => x.member_id === t.author_id)?.prenom;
  const changer = async (n: string) => {
    const { error } = await supabase.from("transactions").update({ pour: n || null }).eq("id", t.id);
    if (error) alert(error.message); else { t.pour = n || null; set(n); }
  };
  return (
    <span className="flex items-center gap-2 text-xs text-mute">
      {t.type === "expense" && (modifiable ? <PourSelect value={v} onChange={changer} /> : <span>{m.find(x => x.member_id === v)?.prenom ?? "Commun"}</span>)}
      {auteur && `saisi par ${auteur}`}
    </span>
  );
}

export function Repartition({ txs, value, onChange }: { txs: T[]; value: string; onChange: (v: string) => void }) {
  const m = useMembres();
  if (m.length < 2) return null;
  const now = new Date(), mois = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const total = (k: string) => txs.filter(t => t.type === "expense" && t.date.startsWith(mois) && (!k || (t.pour || "commun") === k))
    .reduce((s, t) => s + Number(t.amount), 0);
  const choix = [["", "Tout"], ["commun", "Commun"], ...m.map(x => [x.member_id, x.prenom])];
  return (
    <div className="flex flex-wrap gap-2" aria-label="Dépenses du mois par personne">
      {choix.map(([k, l]) => (
        <button type="button" key={k} onClick={() => onChange(k)} className={`rounded-full px-3 py-1.5 text-sm ${value === k ? "pill-on" : "pill"}`}>
          {l} · {Math.round(total(k)).toLocaleString("fr-FR")} Ar
        </button>
      ))}
    </div>
  );
}

export function CaissePanel() {
  const m = useMembres();
  const [moi, setMoi] = useState(""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  const vide = { parent: "", prenom: "", email: "", password: "" };
  const [f, setF] = useState(vide);
  const [edit, setEdit] = useState<{ id: string; prenom: string; email: string; password: string } | null>(null);
  useEffect(() => { supabase.auth.getUser().then(({ data }) => setMoi(data.user?.id ?? "")); }, []);
  if (!moi) return null;
  const parent = m.find(x => x.member_id === x.owner_id);
  const enfant = m.some(x => x.member_id === moi && x.owner_id !== moi);
  const enfants = m.filter(x => x.member_id !== x.owner_id);
  const appel = async (body: Record<string, unknown>) => {
    setBusy(true); setMsg("");
    const { error } = await supabase.functions.invoke("compte-enfant", { body });
    if (!error) { window.location.reload(); return; }
    const d = await (error as { context?: Response }).context?.json?.().catch(() => null);
    setMsg(d?.error ?? "Service indisponible. Réessayez."); setBusy(false);
  };
  const champ = (k: keyof typeof vide, label: string, type = "text") => (
    <label className="block text-sm">{label}
      <input className="w-full rounded-xl border border-line bg-transparent px-3 py-2" type={type} required autoComplete={type === "password" ? "new-password" : "off"}
        minLength={type === "password" ? 8 : undefined} maxLength={type === "text" ? 30 : undefined} value={f[k]} onChange={e => setF({ ...f, [k]: e.target.value })} />
    </label>
  );
  if (enfant) return <div className="rounded-2xl border border-line p-4">Compte enfant rattaché à {parent?.prenom}.</div>;
  return (
    <form className="rounded-2xl border border-line p-4 space-y-3" onSubmit={e => { e.preventDefault(); appel(f); }}>
      <h3 className="font-semibold">Comptes enfants</h3>
      {enfants.map(x => (
        <div key={x.member_id} className="flex justify-between items-center">
          <span className="flex-1">{x.prenom}</span>
          <button type="button" className="pill rounded-xl px-3 py-1.5 text-sm mr-2" onClick={() => setEdit({ id: x.member_id, prenom: x.prenom, email: "", password: "" })}>Modifier</button>
          <button type="button" className="pill rounded-xl px-3 py-1.5 text-sm" disabled={busy}
            onClick={() => confirm(`Retirer le compte de ${x.prenom} ?`) && appel({ action: "supprimer", id: x.member_id })}>Retirer</button>
        </div>
      ))}
      {edit && (
        <div className="space-y-2 border border-line rounded-xl p-3">
          {([["prenom", "Prénom", "text"], ["email", "Nouvel e-mail (facultatif)", "email"], ["password", "Nouveau mot de passe (facultatif)", "password"]] as const).map(([k, l, t]) => (
            <label key={k} className="block text-sm">{l}
              <input className="w-full rounded-xl border border-line bg-transparent px-3 py-2" type={t} autoComplete="new-password" value={edit[k]} onChange={e => setEdit({ ...edit, [k]: e.target.value })} />
            </label>
          ))}
          <button type="button" className="pill rounded-xl px-4 py-2 mr-2" disabled={busy} onClick={() => appel({ action: "modifier", ...edit })}>Enregistrer</button>
          <button type="button" className="pill rounded-xl px-4 py-2" onClick={() => setEdit(null)}>Annuler</button>
        </div>
      )}
      {enfants.length >= 3 ? <p className="text-sm text-mute">Maximum de 3 comptes enfants atteint.</p> : <>
      {!parent && champ("parent", "Votre prénom")}
      {champ("prenom", "Prénom de l’enfant")}
      {champ("email", "E-mail du compte", "email")}
      {champ("password", "Mot de passe (8 caractères minimum)", "password")}
      <button className="pill rounded-xl px-4 py-2" disabled={busy}>{busy ? "Patientez…" : "Créer un compte enfant"}</button>
      </>}
      {msg && <p role="alert" className="text-sm text-neg">{msg}</p>}
    </form>
  );
}

export function NomsComptes() {
  const m = useMembres();
  const [moi, setMoi] = useState("");
  useEffect(() => { supabase.auth.getUser().then(({ data }) => setMoi(data.user?.id ?? "")); }, []);
  const enfants = m.filter(x => x.member_id !== x.owner_id);
  const noms = (enfants.some(x => x.member_id === moi) ? enfants.filter(x => x.member_id === moi) : enfants).map(x => x.prenom);
  if (!noms.length) return null;
  return <div className="text-sm italic text-soft" style={{ fontFamily: "Georgia, 'Times New Roman', serif" }}>{noms.join(" · ")}</div>;
}

export function NomParent() {
  const [moi, setMoi] = useState(""); const [nom, setNom] = useState(""); const [msg, setMsg] = useState("");
  const [visible, setVisible] = useState(false); const [busy, setBusy] = useState(false);
  useEffect(() => { (async () => {
    const { data } = await supabase.auth.getUser();
    const u = data.user; if (!u || u.app_metadata.enfant_de) return;
    const m = await lire(), ligne = m.find(x => x.member_id === u.id);
    if (ligne && ligne.owner_id !== u.id) return;
    setMoi(u.id); setNom(ligne?.prenom ?? ""); setVisible(true);
  })(); }, []);
  if (!visible || !moi) return null;
  const enregistrer = async (e: { preventDefault(): void }) => {
    e.preventDefault(); setBusy(true);
    const { error } = await supabase.rpc("set_nom_parent", { p_nom: nom.trim() });
    setBusy(false); cache = null; setMsg(error ? "Enregistrement impossible. Réessayez." : "Nom enregistré.");
  };
  return (
    <form className="rounded-2xl border border-line p-4 space-y-2" onSubmit={enregistrer}>
      <label className="block text-sm">Nom du compte mère
        <input className="w-full rounded-xl border border-line bg-transparent px-3 py-2" required maxLength={30} value={nom} onChange={e => { setNom(e.target.value); setMsg(""); }} />
      </label>
      <button className="pill rounded-xl px-4 py-2" disabled={busy || !nom.trim()}>Enregistrer</button>
      {msg && <p role="status" className="text-sm text-mute">{msg}</p>}
    </form>
  );
}

export function CaseCommune({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  if (useMembres().length < 2) return null;
  return (
    <label className="flex items-center gap-2 text-sm py-1 cursor-pointer">
      <input type="checkbox" className="h-5 w-5" checked={value} onChange={e => onChange(e.target.checked)} />
      Dépense commune
    </label>
  );
}

export function useEnfant() {
  const m = useMembres();
  const [moi, setMoi] = useState("");
  useEffect(() => { supabase.auth.getUser().then(({ data }) => setMoi(data.user?.id ?? "")); }, []);
  return m.some(x => x.member_id === moi && x.owner_id !== moi);
}
