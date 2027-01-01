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

export function TxPour({ t }: { t: T }) {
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
      {t.type === "expense" && <PourSelect value={v} onChange={changer} />}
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
  const [moi, setMoi] = useState(""); const [prenom, setPrenom] = useState("");
  const [code, setCode] = useState(""); const [invite, setInvite] = useState(""); const [msg, setMsg] = useState("");
  useEffect(() => { supabase.auth.getUser().then(({ data }) => setMoi(data.user?.id ?? "")); }, []);
  const appel = async (fn: string, args?: Record<string, unknown>) => {
    const { data, error } = await supabase.rpc(fn, args);
    if (error) { setMsg(error.message); return; }
    cache = null;
    if (fn === "create_invite") setInvite(String(data)); else window.location.reload();
  };
  const invitePossible = !m.some(x => x.member_id === moi && x.owner_id !== moi) && m.length < 2;
  const champ = "w-full rounded-xl border border-line bg-transparent px-3 py-2";
  const bouton = "pill rounded-xl px-4 py-2";
  return (
    <div className="rounded-2xl border border-line p-4 space-y-3 text-left">
      <h3 className="font-semibold">Caisse partagée</h3>
      {m.length > 1 && <p>Membres : {m.map(x => x.prenom).join(" et ")}</p>}
      {m.length < 2 && <input className={champ} placeholder="Votre prénom" maxLength={30} value={prenom} onChange={e => setPrenom(e.target.value)} />}
      {invitePossible && <button type="button" className={bouton} disabled={!prenom.trim()} onClick={() => appel("create_invite", { p_prenom: prenom.trim() })}>Inviter mon partenaire</button>}
      {invite && <p>Code à transmettre (valable 24 h) : <b className="select-all">{invite}</b></p>}
      {m.length < 2 && <div className="flex gap-2">
        <input className={champ} placeholder="Code reçu" value={code} onChange={e => setCode(e.target.value)} />
        <button type="button" className={bouton} disabled={!prenom.trim() || !code.trim()} onClick={() => appel("join_caisse", { p_code: code, p_prenom: prenom.trim() })}>Rejoindre</button>
      </div>}
      {m.length > 1 && <button type="button" className={bouton} onClick={() => confirm("Arrêter le partage ? Les données restent chez le créateur de la caisse.") && appel("leave_caisse")}>Quitter le partage</button>}
      {msg && <p role="alert" className="text-sm text-neg">{msg}</p>}
    </div>
  );
}
