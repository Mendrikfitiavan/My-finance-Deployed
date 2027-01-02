import { T } from "./Icons";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./lib/supabase";
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, ReferenceLine } from "recharts";

const ar = (n: number) =>
  new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(n).replace(/[\u202f\u00a0]/g, " ") + " Ar";
const ymd = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
const today = () => ymd(new Date());
let ensured = false;

const TYPES: Record<string, [string, number]> = {
  income: ["Revenu", 1], expense: ["Dépense", -1],
  savings_deposit: ["Versement d’épargne", -1], savings_withdrawal: ["Retrait d’épargne", 1], savings_spend: ["Dépense via un projet", -1],
  momo_deposit: ["Mobile Money : dépôt", -1], momo_topup: ["Mobile Money : ajout", 0], momo_withdrawal: ["Mobile Money : retrait", 1],
  loan_received: ["Argent emprunté", 1], debt_repayment: ["Remboursement de dette", -1],
  loan_given: ["Argent prêté", -1], repayment_received: ["Remboursement reçu", 1],
};

const inp = "text-fg bg-night/70 border border-line rounded-xl px-3 py-2 w-full min-w-0 transition";
const btn = "btn-glow text-night font-semibold rounded-xl px-4 py-2";
const btn2 = "border border-line text-fg rounded-xl px-3 py-2 text-sm hover:border-accent hover:bg-white/5 transition";
const card = "glass rounded-2xl p-4";
const sub = "text-mute text-sm";

type Summary = { account_id: string; balance: number; savings: number; debts: number; receivables: number; net_worth: number; momo: number };
type Cat = { id: string; name: string; kind: string; color?: string; icon?: string | null };
type Tx = { id: string; type: string; amount: number; date: string; description: string | null; debt_id: string | null; savings_goal_id: string | null; category_id: string | null; payment_method: string | null; comment: string | null; exclude_from_budget: boolean; momo_wallet: string | null; fee: number; categories: { name: string; icon?: string | null; color?: string | null } | null };
type Goal = { id: string; name: string; target_amount: number; deadline: string | null; saved: number; auto_deposit: boolean; auto_mode: string; auto_value: number };
type Debt = { id: string; person_name: string; kind: "debt" | "receivable"; initial_amount: number; due_date: string | null; paid: number; remaining: number; status: string };
type Sub = { id: string; category_id: string; name: string; amount: number; frequency: string; next_due: string; status: string; auto_pay: boolean; categories: { name: string } | null };
type Budget = { id: string; category_id: string | null; amount: number };
type Planned = { id: string; type: string; amount: number; planned_date: string; category_id: string | null; description: string | null };
type Wallet = { id: string; name: string; icon: string | null; kind: string; is_active: boolean };
type Data = { sum: Summary; cats: Cat[]; txs: Tx[]; goals: Goal[]; closed: Goal[]; debts: Debt[]; subs: Sub[]; budgets: Budget[]; momo: Record<string, number>; planned: Planned[]; wallets: Wallet[] };
type P = { d: Data; reload: () => void };

let pushToast: (m: string) => void = () => {};

let UID = (() => { try { return localStorage.getItem("mf-last-uid") || ""; } catch { return ""; } })();
const qk = () => `mf-queue-v1:${UID}`, ck = () => `mf-cache-v1:${UID}`;
async function doSignOut() { try { localStorage.removeItem(ck()); } catch { /* rien */ } await supabase.auth.signOut(); }
type QRow = Record<string, unknown> & { id: string; type: string; amount: number };
const readQ = (): QRow[] => { try { return JSON.parse(localStorage.getItem(qk()) || "[]"); } catch { return []; } };
const writeQ = (q: QRow[]) => { try { localStorage.setItem(qk(), JSON.stringify(q)); } catch { /* stockage plein */ } };
const saveCache = (d: Data) => { try { localStorage.setItem(ck(), JSON.stringify({ at: new Date().toISOString(), d })); } catch { /* stockage plein */ } };
const readCache = (): { at: string; d: Data } | null => { try { const r = localStorage.getItem(ck()); return r ? JSON.parse(r) : null; } catch { return null; } };
const isNetErr = (e: { code?: string; message?: string } | null) => !!e && !e.code && /fetch|network|failed|load|timeout|offline/i.test(e.message ?? "");
const newId = () => crypto.randomUUID ? crypto.randomUUID()
  : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === "x" ? r : (r & 3) | 8).toString(16); });

import { useEnfant, CaseCommune, CaissePanel, NomParent, NomsComptes, Repartition, TxPour } from "./Caisse";

async function addTx(acc: string, o: Record<string, unknown>) {
  const row = { id: newId(), account_id: acc, ...o } as QRow;
  const queue = () => { writeQ([...readQ(), row]); pushToast("📴 Enregistré hors ligne"); return true; };
  if (!navigator.onLine) return queue();
  const { error } = await supabase.from("transactions").insert(row);
  if (error) { if (isNetErr(error)) return queue(); alert(error.message); return false; }
  pushToast("✓ Opération enregistrée");
  return true;
}

let flushing = false;
async function flushQueue() {
  if (flushing) return { sent: 0 };
  flushing = true; let q = readQ(), sent = 0;
  try {
    while (q.length) {
      const { error } = await supabase.from("transactions").insert(q[0]);
      if (error && isNetErr(error)) break;
      if (error && error.code !== "23505") alert(`Une opération enregistrée hors ligne a été refusée : ${error.message}`);
      else sent++;
      q = q.slice(1); writeQ(q);
    }
  } finally { flushing = false; }
  return { sent };
}

// Affiche tout de suite l'effet des opérations encore en attente d'envoi
function applyPending(d: Data): Data {
  const q = readQ(); if (!q.length) return d;
  const x: Data = JSON.parse(JSON.stringify(d));
  const plus = ["income", "savings_withdrawal", "loan_received", "repayment_received", "momo_withdrawal"], zero = ["savings_spend", "momo_topup"];
  for (const r of q) {
    const a = Number(r.amount), f = Number(r.fee || 0), t = String(r.type), w = String(r.momo_wallet ?? "");
    x.sum.balance = Number(x.sum.balance) + (zero.includes(t) ? 0 : plus.includes(t) ? a : -a);
    if (t === "savings_deposit") x.sum.savings += a;
    if (t === "savings_withdrawal" || t === "savings_spend") x.sum.savings -= a;
    if (r.savings_goal_id) { const g = x.goals.find(z => z.id === r.savings_goal_id); if (g) g.saved = Number(g.saved) + (t === "savings_deposit" ? a : -a); }
    if (t === "momo_deposit" || t === "momo_topup") { x.momo[w] = (x.momo[w] ?? 0) + a; x.sum.momo += a; }
    if (t === "momo_withdrawal") { x.momo[w] = (x.momo[w] ?? 0) - a - f; x.sum.momo -= a + f; }
    if (t === "debt_repayment" || t === "repayment_received") {
      if (t === "debt_repayment") x.sum.debts -= a; else x.sum.receivables -= a;
      const db = x.debts.find(z => z.id === r.debt_id);
      if (db) { db.paid = Number(db.paid) + a; db.remaining = Number(db.remaining) - a; if (db.remaining <= 0) db.status = "closed"; }
    }
    x.txs.unshift({ id: String(r.id), type: t, amount: a, date: String(r.date ?? today()), description: (r.description as string) ?? null, debt_id: (r.debt_id as string) ?? null,
      savings_goal_id: (r.savings_goal_id as string) ?? null, category_id: (r.category_id as string) ?? null, payment_method: null, comment: null,
      exclude_from_budget: !!r.exclude_from_budget, momo_wallet: w || null, fee: f,
      categories: r.category_id ? { name: x.cats.find(c => c.id === r.category_id)?.name ?? "" } : null });
  }
  x.txs.sort((p1, p2) => p2.date.localeCompare(p1.date));
  x.sum.net_worth = Number(x.sum.balance) + x.sum.savings + x.sum.momo + x.sum.receivables - x.sum.debts;
  return x;
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [recovery, setRecovery] = useState(RECOVERY);
  const [toast, setToast] = useState("");
  pushToast = (m: string) => { setToast(m); setTimeout(() => setToast(""), 2200); };
  useEffect(() => {
    const adopt = (s: Session | null) => {
      const id = s?.user?.id; if (!id) return;
      UID = id;
      try {
        localStorage.setItem("mf-last-uid", id);
        const lq = localStorage.getItem("mf-queue-v1");
        if (lq) { if (!localStorage.getItem(qk())) localStorage.setItem(qk(), lq); localStorage.removeItem("mf-queue-v1"); }
        localStorage.removeItem("mf-cache-v1");
      } catch { /* rien */ }
    };
    supabase.auth.getSession().then(({ data }) => {
      adopt(data.session);
      const stored = Object.keys(localStorage).some(k => /^sb-.+-auth-token$/.test(k));
      setSession(data.session ?? (!navigator.onLine && stored ? ({ offline: true } as unknown as Session) : null)); setReady(true);
    });
    const { data } = supabase.auth.onAuthStateChange((e, s) => { adopt(s); setSession(prev => (!s && prev && (prev as unknown as { offline?: boolean }).offline && e !== "SIGNED_OUT") ? prev : s); });
    const back = () => { supabase.auth.getSession().then(({ data: r }) => { if (!r.session) setSession(null); }); };
    window.addEventListener("online", back);
    return () => { data.subscription.unsubscribe(); window.removeEventListener("online", back); };
  }, []);
  if (!ready) return <Splash />;
  return <>{session && recovery ? <Login initial="reset" onDone={() => setRecovery(false)} /> : session ? <Home /> : <Login />}{toast && <div className="toast glass"><T>{toast}</T></div>}</>;
}

const RECOVERY = location.hash.includes("type=recovery");
type AuthMode = "in" | "up" | "forgot" | "reset";
const AUTH_LABEL: Record<AuthMode, string> = { in: "Se connecter", up: "Créer un compte", forgot: "Envoyer le lien", reset: "Changer le mot de passe" };

function Login({ initial = "in", onDone }: { initial?: AuthMode; onDone?: () => void }) {
  const [mode, setMode] = useState<AuthMode>(initial);
  const [email, setEmail] = useState(""); const [pw, setPw] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr(""); setBusy(true);
    const url = location.origin + location.pathname;
    const { error } = mode === "in" ? await supabase.auth.signInWithPassword({ email, password: pw })
      : mode === "up" ? await supabase.auth.signUp({ email, password: pw, options: { emailRedirectTo: url } })
      : mode === "forgot" ? await supabase.auth.resetPasswordForEmail(email, { redirectTo: url })
      : await supabase.auth.updateUser({ password: pw });
    setBusy(false);
    if (error) setErr(error.message);
    else if (mode === "up" || mode === "forgot") setErr("Consultez votre boîte e-mail pour continuer.");
    else onDone?.();
  };
  const link = (m: AuthMode, label: string) => <button type="button" className={`${sub} underline w-full py-2`} onClick={() => { setMode(m); setErr(""); }}>{label}</button>;
  return (
    <div className="min-h-screen grid place-items-center p-4 relative overflow-hidden">
      <div className="orb orb1" style={{ position: "fixed" }} /><div className="orb orb2" style={{ position: "fixed" }} />
      <form onSubmit={submit} className={`${card} page w-full max-w-sm space-y-4`} style={{ padding: 28 }}>
        <div className="text-center space-y-2"><div className="logo-orb mx-auto">Ar</div><h1 className="text-xl font-bold tracking-[0.3em]">MY <span className="text-accent">FINANCE</span></h1><p className={sub}>Vos finances, sous contrôle</p></div>
        {mode !== "reset" && <input className={inp} type="email" placeholder="E-mail" value={email} onChange={e => setEmail(e.target.value)} required />}
        {mode !== "forgot" && <input className={inp} type="password" minLength={mode === "in" ? undefined : 8} placeholder={mode === "in" ? "Mot de passe" : "Mot de passe (8 caractères minimum)"} value={pw} onChange={e => setPw(e.target.value)} required />}
        {err && <p className="text-neg text-sm">{err}</p>}
        <button className={`${btn} w-full`} disabled={busy}>{AUTH_LABEL[mode]}</button>
        {mode === "in" && <>{link("up", "Créer un compte")}{link("forgot", "Mot de passe oublié ?")}</>}
        {(mode === "up" || mode === "forgot") && link("in", "Retour à la connexion")}
      </form>
    </div>
  );
}

function Setup({ onDone }: { onDone: () => void }) {
  const [bal, setBal] = useState(""); const [date, setDate] = useState(today());
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const { error } = await supabase.rpc("seed_default_data", { p_balance: Number(bal), p_date: date });
    if (error) alert(error.message); else onDone();
  };
  return (
    <div className="min-h-screen grid place-items-center p-4">
      <form onSubmit={submit} className={`${card} w-full max-w-sm space-y-3`}>
        <h2 className="font-semibold">Bienvenue ! Votre solde de départ</h2>
        <input className={inp} type="number" min="0" step="any" placeholder="Montant (Ar)" value={bal} onChange={e => setBal(e.target.value)} required />
        <input className={inp} type="date" value={date} onChange={e => setDate(e.target.value)} required />
        <button className={`${btn} w-full`}>Commencer</button>
      </form>
    </div>
  );
}

const TABS: [string, string, string][] = [["home", "Accueil", "🏠"], ["tx", "Transactions", "💸"], ["goals", "Projets", "🎯"], ["momo", "Autre", "👛"], ["data", "Data", "🗂️"]];

function Home() {
  const [d, setD] = useState<Data | null | undefined>(undefined);
  const [tab, setTab] = useState("home");
  const [sec, setSec] = useState("flow");
  const [quick, setQuick] = useState<string | null>(null);
  const [info, setInfo] = useState<{ offline: boolean; pending: number; at?: string }>({ offline: false, pending: 0 });
  const [fail, setFail] = useState(false);
  const go = (t: string, sc?: string) => { setTab(t); if (sc) setSec(sc); window.scrollTo({ top: 0, behavior: "smooth" }); };
  const load = async () => {
    if (navigator.onLine) {
      const r = await flushQueue();
      if (r.sent) pushToast(`✓ ${r.sent} opération(s) synchronisée(s)`);
    }
    if (navigator.onLine && !ensured) {
      ensured = true;
      const all = await supabase.from("categories").select("id,name").eq("kind", "expense");
      if (!all.error) {
        const rows = (all.data ?? []) as { id: string; name: string }[];
        const have = new Set(rows.map(r => normName(r.name)));
        if (!have.has("projets")) await supabase.from("categories").insert({ name: "Projets", kind: "expense", color: "#60A5FA", icon: "🎯" });
        if (!have.has("mobile et internet")) {
          const cr = rows.find(r => normName(r.name) === "credit");
          if (cr) await supabase.from("categories").update({ name: "Mobile et Internet" }).eq("id", cr.id);
          else await supabase.from("categories").insert({ name: "Mobile et Internet", kind: "expense", color: "#8FB8E0", icon: "📱" });
        }
      }
    }
    if (navigator.onLine) await supabase.rpc("process_due_subscriptions");
    const [s, c, t, g, db, sb, bg, mm, pl, wl] = await Promise.all([
      supabase.from("v_summary").select("*").maybeSingle(),
      supabase.from("categories").select("id,name,kind,color,icon").eq("is_active", true).order("name"),
      supabase.from("transactions").select("id,type,amount,date,description,debt_id,savings_goal_id,category_id,payment_method,comment,exclude_from_budget,momo_wallet,fee,pour,author_id,categories(name,icon,color)")
        .order("date", { ascending: false }).order("created_at", { ascending: false }).limit(1000),
      supabase.from("v_savings_goals").select("*").order("created_at"),
      supabase.from("v_debts").select("*").order("created_at", { ascending: false }),
      supabase.from("recurring_expenses").select("*,categories(name)").order("next_due"),
      supabase.from("budgets").select("id,category_id,amount"),
      supabase.from("v_momo_wallets").select("momo_wallet,balance"),
      supabase.from("planned_transactions").select("id,type,amount,planned_date,category_id,description").eq("status", "planned").order("planned_date"),
      supabase.from("wallets").select("id,name,icon,kind,is_active").order("position").order("created_at"),
    ]);
    if (s.error) {
      const c0 = readCache();
      if (c0) { syncWallets(c0.d.wallets ?? []); setFail(false); setD(applyPending(c0.d)); setInfo({ offline: true, pending: readQ().length, at: c0.at }); return; }
      setFail(true); return;
    }
    const dts = (db.data ?? []) as Debt[]; const allG = (g.data ?? []) as Goal[];
    const tot = (k: string) => dts.filter(x => x.kind === k).reduce((a, x) => a + Number(x.remaining), 0);
    const momo: Record<string, number> = {};
    ((mm.data ?? []) as { momo_wallet: string; balance: number }[]).forEach(r => { momo[r.momo_wallet] = Number(r.balance); });
    const momoTot = Object.values(momo).reduce((a, b) => a + b, 0);
    const bs = s.data as Summary | null;
    const sm = bs ? { ...bs, savings: allG.reduce((a, x) => a + Number(x.saved), 0), debts: tot("debt"), receivables: tot("receivable"), momo: momoTot, net_worth: 0 } : null;
    if (sm) sm.net_worth = Number(sm.balance) + sm.savings + momoTot + sm.receivables - sm.debts;
    const nd: Data | null = sm ? { sum: sm, momo, planned: (pl.data ?? []) as Planned[], wallets: (wl.data ?? []) as Wallet[], cats: ((c.data ?? []) as Cat[]).filter(x => x.name !== "Abonnements"), txs: (t.data ?? []) as unknown as Tx[], goals: allG.filter(x => (x as Goal & { status: string }).status === "active"), closed: allG.filter(x => (x as Goal & { status: string }).status === "archived"), debts: dts, subs: (sb.data ?? []) as unknown as Sub[], budgets: (bg.data ?? []) as Budget[] } : null;
    if (nd) { syncWallets(nd.wallets); saveCache(nd); }
    setFail(false); setD(nd ? applyPending(nd) : null);
    setInfo({ offline: false, pending: readQ().length });
  };
  useEffect(() => { load(); }, []);
  useEffect(() => {
    const on = () => { load(); };
    const off = () => setInfo(i => ({ ...i, offline: true, pending: readQ().length }));
    window.addEventListener("online", on); window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if ((e.key === "n" || e.key === "N") && !/INPUT|SELECT|TEXTAREA/.test((e.target as HTMLElement).tagName)) setQuick("expense"); };
    window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h);
  }, []);
  if (d === undefined) return fail
    ? <div className="min-h-screen grid place-items-center p-6 text-center"><div className="space-y-4"><div className="logo-orb mx-auto">Ar</div><p>Impossible de charger vos données.<br />Vérifiez votre connexion.</p><button className={btn} onClick={() => { setFail(false); load(); }}>Réessayer</button></div></div>
    : <Splash />;
  if (d === null) return <Setup onDone={load} />;

  return (
    <div className="min-h-screen md:flex">
      <aside className="hidden md:flex flex-col w-64 shrink-0 p-5 gap-1 sticky top-0 h-screen glass border-r border-line" style={{ borderRadius: 0 }}>
        <div className="flex items-center gap-3 mb-5"><div className="logo-orb sm">Ar</div><div><h1 className="text-lg font-bold tracking-[0.22em]">MY <span className="text-accent">FINANCE</span></h1><NomsComptes /></div></div>
        <div className="glass rounded-2xl p-3 mb-4"><div className="text-xs text-mute">Solde disponible</div><div className={`text-lg font-bold ${d.sum.balance < 0 ? "text-neg" : ""}`}><Count v={d.sum.balance} /></div><div className="text-xs text-mute mt-1">Patrimoine <b className="text-soft"><Count v={d.sum.net_worth} /></b></div></div>
        {TABS.map(([k, l, i]) => (
          <button key={k} onClick={() => setTab(k)} className={`nav-item ${tab === k ? "nav-on" : ""}`}><span className="nav-ic"><T>{i}</T></span> <T>{l}</T></button>
        ))}
        <button className={`nav-item mt-auto ${tab === "account" ? "nav-on" : ""}`} onClick={() => go("account")}><span className="nav-ic"><T>{"👤"}</T></span> Compte</button>
      </aside>
      <main className="flex-1 min-w-0 w-full max-w-5xl mx-auto p-4 md:p-8 pb-28 md:pb-8 space-y-4">
        <header className="md:hidden flex justify-between items-center">
          <div className="flex items-center gap-2"><div className="logo-orb sm">Ar</div><div><h1 className="font-bold tracking-[0.2em]">MY <span className="text-accent">FINANCE</span></h1><NomsComptes /></div></div>
          <div className="text-right leading-tight"><div className="text-[10px] text-mute uppercase tracking-wider">Solde</div><div className={`font-bold text-sm ${d.sum.balance < 0 ? "text-neg" : ""}`}><Count v={d.sum.balance} /></div></div>
          <button className={btn2} aria-label="Compte" onClick={() => go("account")}><T>{"👤"}</T></button>
        </header>
        <T>{(info.offline || info.pending > 0) && (
          <div className="glass rounded-2xl px-4 py-3 text-sm flex items-center gap-3 border border-accent/40">
            <span className="text-xl"><T>{info.offline ? "📴" : "🔄"}</T></span>
            <div className="flex-1">
              {info.offline ? <>Mode hors ligne{info.at ? ` · données du ${new Date(info.at).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}` : ""}</> : "Synchronisation en attente"}
              {info.pending > 0 && <div className={sub}>{info.pending} opération(s) en attente d’envoi</div>}
            </div>
            {!info.offline && <button className={btn2} onClick={() => load()}>Synchroniser</button>}
          </div>)}</T>
        <div key={`${tab}-${sec}`} className="page space-y-4">
          {tab === "account" && <Compte />}
          {tab === "home" && <Dashboard d={d} reload={load} go={go} quick={setQuick} />}
          <T>{tab === "tx" && <>
            <Tabs sticky items={[["flow", "💸 Entrées / sorties"], ["subs", "🔁 Abonnements"], ["budgets", "📊 Budgets"], ["debts", "🤝 Dettes"], ["plan", "🔮 Prévisions"], ["cats", "🏷️ Catégories"]]} value={sec} onChange={setSec} />
            {sec === "flow" && <Transactions d={d} reload={load} />}
            {sec === "subs" && <Subs d={d} reload={load} />}
            {sec === "budgets" && <Budgets d={d} reload={load} />}
            {sec === "debts" && <Debts d={d} reload={load} />}
            {sec === "plan" && <Forecast d={d} reload={load} />}
            {sec === "cats" && <Categories d={d} reload={load} />}
          </>}</T>
          {tab === "goals" && <Goals d={d} reload={load} />}
          {tab === "momo" && <MobileMoney d={d} reload={load} />}
          {tab === "data" && <DataTab d={d} reload={load} />}
        </div>
      </main>
      <nav className="md:hidden fixed z-40 left-3 right-3 bottom-3 glass rounded-2xl grid grid-cols-5 px-1" style={{ marginBottom: "env(safe-area-inset-bottom)" }}>
        {TABS.map(([k, l, i]) => (
          <button key={k} onClick={() => setTab(k)} className={`mnav ${tab === k ? "mnav-on" : ""}`}><span className="ic"><T>{i}</T></span><T>{l}</T></button>
        ))}
      </nav>
      <button className="fab" onClick={() => setQuick("expense")} aria-label="Nouvelle opération" title="Nouvelle opération (touche N)">＋</button>
      {quick && <QuickAdd d={d} reload={load} init={quick} onClose={() => setQuick(null)} />}
    </div>
  );
}

function Dashboard({ d, go, quick }: P & { go: (t: string, s?: string) => void; quick: (t: string) => void }) {
  const { sum, txs } = d;
  const m = today().slice(0, 7);
  const inM = txs.filter(t => t.date.slice(0, 7) === m);
  const tot = (a: Tx[], type: string) => a.filter(t => type === "expense" ? (t.type === "expense" || t.type === "savings_spend") : t.type === type).reduce((s, t) => s + Number(t.amount), 0);
  const by: Record<string, number> = {};
  inM.filter(t => t.type === "expense" || t.type === "savings_spend").forEach(t => { const k = t.categories?.name ?? "Autres"; by[k] = (by[k] ?? 0) + Number(t.amount); });
  const cats = Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const now = new Date();
  const months = Array.from({ length: 6 }, (_, i) => {
    const x = new Date(now.getFullYear(), now.getMonth() - 5 + i, 1);
    const k = ymd(x).slice(0, 7); const a = txs.filter(t => t.date.slice(0, 7) === k);
    return { k, l: x.toLocaleDateString("fr-FR", { month: "short" }), r: tot(a, "income"), e: tot(a, "expense") };
  });
  const mon = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  const weeks = Array.from({ length: 8 }, (_, i) => {
    const ws = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() - 7 * (7 - i));
    const a = ymd(ws), b = ymd(new Date(ws.getFullYear(), ws.getMonth(), ws.getDate() + 6));
    const w = txs.filter(t => t.date >= a && t.date <= b);
    return { k: a, l: ws.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" }), r: tot(w, "income"), e: tot(w, "expense") };
  });
  const brows = budgetStats(d).rows.sort((a, b) => b.pct - a.pct).slice(0, 4);
  const spark = Array.from({ length: 14 }, (_, i) => {
    const dd = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 13 + i));
    return txs.filter(t => t.date === dd && (t.type === "expense" || t.type === "savings_spend")).reduce((a, t) => a + Number(t.amount), 0);
  });
  const mini = (l: string, v: number, c = "") => <div className={`${card} lift`}><div className={sub}><T>{l}</T></div><div className={`text-lg font-bold ${c}`}><Count v={v} /></div></div>;
  return (
    <>
      <div>
        <h2 className="text-2xl font-bold"><span className="grad-text">Bonjour</span> <span className="wave"><T>{"👋"}</T></span></h2>
        <p className={`${sub} capitalize`}>{now.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })}</p>
      </div>
      <div className="hero rounded-3xl p-6 overflow-hidden">
        <div className="orb orb1" /><div className="orb orb2" />
        <div className="relative">
          <div className={sub}>Solde disponible</div>
          <div className={`text-4xl md:text-5xl font-bold tracking-tight glow-text ${sum.balance < 0 ? "text-neg" : ""}`}><Count v={sum.balance} /></div>
          <div className="mt-2 text-sm text-mute">Patrimoine net · <b className="text-fg"><Count v={sum.net_worth} /></b></div>
          <div className="mt-4 text-xs text-mute">Dépenses des 14 derniers jours</div>
          <Spark data={spark} />
        </div>
      </div>
      <Alerts d={d} />
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        {mini("Revenus du mois", tot(inM, "income"), "text-pos")}
        {mini("Dépenses du mois", tot(inM, "expense"), "text-neg")}
        {mini("Épargne", sum.savings)}
        {mini("Portefeuilles", sum.momo ?? 0)}
        <div className={card}><div className={sub}>Dettes · Créances</div><div className="text-sm">Je dois <b className="text-neg">{ar(sum.debts)}</b></div><div className="text-sm">On me doit <b className="text-pos">{ar(sum.receivables)}</b></div></div>
      </div>
      {brows.length > 0 && <div className={card}>
        <div className="flex justify-between items-center mb-3"><h3 className="font-semibold">Budgets du mois</h3><button className="text-xs text-soft" onClick={() => go("tx", "budgets")}>Voir tout ›</button></div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {brows.map(r => <div key={r.id} className="flex flex-col items-center gap-1 min-w-0"><Ring pct={r.pct} /><div className="text-sm truncate max-w-full">{r.name}</div><div className="text-xs text-mute">{ar(r.spent)} / {ar(r.limit)}</div></div>)}
        </div>
      </div>}
      <div className="grid md:grid-cols-2 gap-4">
        <Bars title="Revenus et dépenses par semaine" data={weeks} unit="Cette semaine" />
        <Bars title="Revenus et dépenses par mois" data={months} unit="Ce mois" />
        <div className={`${card} md:col-span-2`}>
          <h3 className="font-semibold mb-3">Dépenses par catégorie (ce mois)</h3>
          {cats.length ? cats.map(([k, v]) => (
            <div key={k} className="mb-2"><div className="flex justify-between text-sm"><span>{k}</span><b>{ar(v)}</b></div>
              <div className="h-2 bg-night rounded"><div className="h-2 rounded bg-soft bar-fill" style={{ width: `${v / cats[0][1] * 100}%` }} /></div></div>
          )) : <p className={sub}>Aucune dépense ce mois.</p>}
        </div>
      </div>
      <div className={card}>
        <h3 className="font-semibold mb-2">Dernières transactions</h3>
        {txs.slice(0, 5).map(t => <TxRow key={t.id} t={t} />)}
        {!txs.length && <p className={sub}>Aucune transaction pour le moment.</p>}
      </div>
    </>
  );
}

function TxRow({ t, onDel, onEdit }: { t: Tx; onDel?: () => void; onEdit?: () => void }) {
  const s = TYPES[t.type][1];
  return (
    <div className="flex items-center gap-3 py-2 px-2 -mx-2 rounded-xl border-t border-line first:border-0 hover:bg-white/5 transition-colors">
      <div className="min-w-0 flex-1">
        <div className="truncate"><T>{t.categories?.icon ? `${t.categories.icon} ` : ""}</T>{t.description || t.categories?.name || TYPES[t.type][0]}</div>
        <div className={sub}>{t.date} · {TYPES[t.type][0]}{t.categories ? ` · ${t.categories.name}` : ""}{t.exclude_from_budget ? " · hors budget" : ""}{t.momo_wallet ? ` · ${WALLETS[t.momo_wallet]}` : ""}{Number(t.fee) > 0 ? ` · frais ${ar(t.fee)}` : ""}</div>
        <TxPour t={t} modifiable={!!onEdit} />
      </div>
      <div className={`font-semibold whitespace-nowrap ${s > 0 ? "text-pos" : s < 0 ? "text-neg" : "text-soft"}`}>{s > 0 ? "+" : s < 0 ? "−" : ""}{ar(t.amount)}</div>
      <T>{onEdit && <button className="text-mute px-1" onClick={onEdit}><T>{"✏️"}</T></button>}</T>
      <T>{onDel && <button className="text-mute px-1" onClick={onDel}><T>{"✕"}</T></button>}</T>
    </div>
  );
}

function Transactions({ d, reload }: P) {
  const [type, setType] = useState("expense");
  const [amount, setAmount] = useState(""); const [date, setDate] = useState(today());
  const [cat, setCat] = useState(""); const [goal, setGoal] = useState(""); const [debt, setDebt] = useState("");
  const [person, setPerson] = useState(""); const [due, setDue] = useState(""); const [desc, setDesc] = useState("");
  const [q, setQ] = useState(""); const [ft, setFt] = useState("");
  const [note, setNote] = useState("");
  const isCat = type === "income" || type === "expense";
  const isGoal = type.startsWith("savings");
  const isNew = type === "loan_received" || type === "loan_given";
  const isRepay = type === "debt_repayment" || type === "repayment_received";
  const catList = d.cats.filter(c => c.kind === type);
  const subCats = new Set(d.subs.map(x => x.category_id));
  const plain = catList.filter(c => !subCats.has(c.id));
  const mySubs = type === "expense" ? d.subs.filter(x => x.status === "active") : [];
  const debtList = d.debts.filter(x => x.status === "open" && x.kind === (type === "debt_repayment" ? "debt" : "receivable"));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setNote(""); const a = Number(amount); let ok = false;
    if (isNew) {
      const { error } = await supabase.rpc("create_debt", { p_person: person, p_kind: type === "loan_received" ? "debt" : "receivable", p_amount: a, p_date: date, p_due: due || null, p_desc: desc || null });
      if (error) alert(error.message); else ok = true;
    } else if (isGoal) {
      const g = goal || d.goals[0]?.id;
      if (!g) { alert("Créez d’abord un projet dans l’onglet Projets."); return; }
      ok = await addTx(d.sum.account_id, { type, amount: a, date, description: desc || null, savings_goal_id: g });
    } else if (isRepay) {
      const x = debtList.find(z => z.id === (debt || debtList[0]?.id));
      if (!x) { alert("Aucune dette ou créance en cours."); return; }
      if (a > x.remaining) { alert(`Le montant dépasse le reste dû (${ar(x.remaining)}).`); return; }
      ok = await addTx(d.sum.account_id, { type, amount: a, date, description: desc || x.person_name, debt_id: x.id });
    } else {
      const cid = cat || plain[0]?.id || catList[0]?.id;
      ok = await addTx(d.sum.account_id, { type, amount: a, date, description: desc || null, category_id: cid });
      if (ok && type === "income" && d.cats.find(c => c.id === cid)?.name === "Salaire") {
        const n = d.goals.filter(g => g.auto_deposit && Number(g.saved) < Number(g.target_amount)).length;
        if (n) setNote(`💡 ${n} dépôt(s) automatique(s) effectué(s) vers vos projets.`);
      }
    }
    if (ok) { setAmount(""); setDesc(""); setPerson(""); setDue(""); reload(); }
  };
  const del = async (t: Tx) => {
    if (t.type === "loan_received" || t.type === "loan_given") { alert("Pour supprimer cette opération, supprimez la dette dans l’onglet Dettes."); return; }
    if (!confirm("Supprimer cette transaction ?")) return;
    await supabase.from("transactions").delete().eq("id", t.id); reload();
  };
  const [pf, setPf] = useState("");
  const list = d.txs.filter(t => (!pf || (t.type === "expense" && ((t as { pour?: string | null }).pour || "commun") === pf)) && (!ft || t.type === ft) && (!q || `${t.description ?? ""} ${t.categories?.name ?? ""}`.toLowerCase().includes(q.toLowerCase())));

  return (
    <>
      <h2 className="text-2xl font-bold">Transactions</h2>
      <Repartition txs={d.txs} value={pf} onChange={setPf} />
      <form onSubmit={submit} className={`${card} grid grid-cols-2 md:grid-cols-4 gap-2`}>
        <select className={`${inp} col-span-2 md:col-span-1`} value={type} onChange={e => setType(e.target.value)}>
          <option value="expense">Dépense</option>
          <option value="income">Revenu</option>
        </select>
        <input className={inp} type="number" min="1" step="any" placeholder="Montant (Ar)" value={amount} onChange={e => setAmount(e.target.value)} required />
        <input className={inp} type="date" value={date} onChange={e => setDate(e.target.value)} required />
        {isCat && <select className={inp} value={cat} onChange={e => setCat(e.target.value)}>
          <optgroup label="Catégories">{plain.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>
          {mySubs.length > 0 && <optgroup label="Mes abonnements">{mySubs.map(x => <option key={x.id} value={x.category_id}>{x.name}</option>)}</optgroup>}
        </select>}
        {isGoal && <select className={inp} value={goal} onChange={e => setGoal(e.target.value)}>{d.goals.length ? d.goals.map(g => <option key={g.id} value={g.id}>{g.name}</option>) : <option value="">Aucun projet</option>}</select>}
        {isRepay && <select className={inp} value={debt} onChange={e => setDebt(e.target.value)}>{debtList.length ? debtList.map(x => <option key={x.id} value={x.id}>{x.person_name} (reste {ar(x.remaining)})</option>) : <option value="">Aucune en cours</option>}</select>}
        {isNew && <input className={inp} placeholder="Nom de la personne" value={person} onChange={e => setPerson(e.target.value)} required />}
        {isNew && <input className={inp} type="date" title="Date d’échéance" value={due} onChange={e => setDue(e.target.value)} />}
        <input className={`${inp} col-span-2`} placeholder="Description (facultatif)" value={desc} onChange={e => setDesc(e.target.value)} />
        <button className={`${btn} col-span-2 md:col-span-4`}>Ajouter</button>
      </form>
      {note && <p className="text-sm text-accent">{note}</p>}
      <div className={card}>
        <div className="flex gap-2 mb-2">
          <input className={inp} placeholder="Rechercher…" value={q} onChange={e => setQ(e.target.value)} />
          <select className={inp} value={ft} onChange={e => setFt(e.target.value)}>
            <option value="">Tous les types</option>
            {Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v[0]}</option>)}
          </select>
        </div>
        <Grouped list={list.slice(0, 100)} render={t => <TxRow key={t.id} t={t} />} />
        {!list.length && <p className={sub}>Aucune transaction.</p>}
      </div>
    </>
  );
}

function Goals({ d, reload }: P) {
  const [name, setName] = useState(""); const [target, setTarget] = useState(""); const [dl, setDl] = useState("");
  const [auto, setAuto] = useState(false); const [mode, setMode] = useState("fixed"); const [val, setVal] = useState("");
  const [flt, setFlt] = useState("open");
  const create = async (e: FormEvent) => {
    e.preventDefault();
    const v = Number(val);
    if (auto && !(v > 0)) { alert("Indiquez le montant ou le pourcentage du dépôt automatique."); return; }
    if (auto && mode === "percent" && v > 100) { alert("Le pourcentage ne peut pas dépasser 100."); return; }
    const { error } = await supabase.from("savings_goals").insert({ name, target_amount: Number(target), deadline: dl || null, auto_deposit: auto, auto_mode: mode, auto_value: auto ? v : 0 });
    if (error) alert(error.message); else { setName(""); setTarget(""); setDl(""); setAuto(false); setVal(""); reload(); }
  };
  return (
    <>
      <h2 className="text-2xl font-bold">Projets d’épargne</h2>
      <form onSubmit={create} className={`${card} grid grid-cols-2 md:grid-cols-4 gap-2`}>
        <input className={`${inp} col-span-2 md:col-span-1`} placeholder="Nom (ex. Voyage)" value={name} onChange={e => setName(e.target.value)} required />
        <input className={inp} type="number" min="1" step="any" placeholder="Objectif (Ar)" value={target} onChange={e => setTarget(e.target.value)} required />
        <input className={inp} type="date" title="Date limite" value={dl} onChange={e => setDl(e.target.value)} />
        <button className={btn}>Créer</button>
        <label className="col-span-2 md:col-span-4 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)} /> Transaction automatique : verser dans ce projet à chaque salaire (facultatif)
        </label>
        {auto && <>
          <select className={inp} value={mode} onChange={e => setMode(e.target.value)}><option value="fixed">Montant fixe</option><option value="percent">% du salaire</option></select>
          <input className={inp} type="number" min="1" step="any" placeholder={mode === "percent" ? "Pourcentage (ex. 10)" : "Montant (Ar)"} value={val} onChange={e => setVal(e.target.value)} />
        </>}
      </form>
      <Tabs items={[["open", `En cours (${d.goals.length})`], ["closed", `Clôturés (${d.closed.length})`]]} value={flt} onChange={setFlt} />
      {flt === "open" ? <>
        {d.goals.map(g => <GoalCard key={g.id} g={g} d={d} reload={reload} />)}
        {!d.goals.length && <p className={sub}>Aucun projet en cours. Créez-en un ci-dessus.</p>}
      </> : <>
        {d.closed.map(g => <ClosedGoalCard key={g.id} g={g} d={d} reload={reload} />)}
        {!d.closed.length && <p className={sub}>Aucun projet clôturé.</p>}
      </>}
    </>
  );
}

function GoalCard({ g, d, reload }: { g: Goal } & P) {
  const [open, setOpen] = useState(false);
  const [a, setA] = useState("");
  const [closing, setClosing] = useState(false);
  const pct = Math.min(100, Math.max(0, Number(g.saved) / Number(g.target_amount) * 100));
  const go = async (type: string) => {
    const n = Number(a); if (!(n > 0)) return;
    if (type === "savings_withdrawal" && n > g.saved) { alert("Retrait supérieur à l’épargne du projet."); return; }
    if (await addTx(d.sum.account_id, { type, amount: n, date: today(), description: g.name, savings_goal_id: g.id })) { setA(""); reload(); }
  };
  const del = async () => {
    if (!confirm("Supprimer ce projet et tous ses versements/retraits ?")) return;
    await supabase.from("transactions").delete().eq("savings_goal_id", g.id);
    await supabase.from("savings_goals").delete().eq("id", g.id); reload();
  };
  return (
    <div className={card}>
      <div role="button" className="cursor-pointer" onClick={() => setOpen(!open)}>
        <div className="flex justify-between items-center gap-2">
          <div className="font-semibold">{g.name} <T>{pct >= 100 && "🎉"}</T></div>
          <span className="text-mute text-sm">{open ? "▲" : "▼"}</span>
        </div>
        {!open && <>
          <div className="h-3 bg-night rounded-full my-3 overflow-hidden"><div className="h-3 bg-accent bar-fill" style={{ width: `${pct}%` }} /></div>
          <div className="flex justify-between text-sm"><b>{ar(g.saved)}</b><span className={sub}>sur {ar(g.target_amount)} · {Math.round(pct)} %</span></div>
        </>}
      </div>
      <T>{open && (
        <div className="mt-3 pt-3 border-t border-line grid md:grid-cols-2 gap-5 md:gap-8 items-center">
          <div className="space-y-3">
          <div className="flex items-center gap-5">
            <Flask pct={pct} w={118} />
            <div className="min-w-0 space-y-1">
              <div className="text-2xl font-bold"><Count v={Number(g.saved)} /></div>
              <div className={sub}>sur {ar(g.target_amount)}</div>
              <div className="text-sm"><T>{pct >= 100 ? "🎉 Objectif atteint !" : <>Reste <b>{ar(Number(g.target_amount) - Number(g.saved))}</b></>}</T></div>
              <div className={sub}>{g.deadline ? `Avant le ${g.deadline}` : "Sans date limite"}</div>
            </div>
          </div>
          <T>{Number(g.auto_value) > 0 && <button className="text-xs text-soft" onClick={async () => { await supabase.from("savings_goals").update({ auto_deposit: !g.auto_deposit }).eq("id", g.id); reload(); }}><T>{"🔁 Auto à chaque salaire : "}</T>{g.auto_mode === "percent" ? `${g.auto_value} %` : ar(g.auto_value)} · {g.auto_deposit ? "activé" : "désactivé"}</button>}</T>
          </div>
          <div className="space-y-3">
          <div className="flex gap-2">
            <input className={inp} type="number" min="1" step="any" placeholder="Montant (Ar)" value={a} onChange={e => setA(e.target.value)} />
            <button className={btn} onClick={() => go("savings_deposit")}>Verser</button>
            <button className={btn2} onClick={() => go("savings_withdrawal")}>Retirer</button>
          </div>
          <div className="flex gap-2">
            <button className={`${btn2} flex-1`} onClick={() => setClosing(true)}>Clôturer le projet</button>
            <button className={btn2} onClick={del}><T>{"🗑 Supprimer"}</T></button>
          </div>
          </div>
        </div>)}</T>
      {closing && <CloseModal g={g} d={d} reload={reload} onClose={() => setClosing(false)} />}
    </div>
  );
}

function Debts({ d, reload }: P) {
  const [person, setPerson] = useState(""); const [kind, setKind] = useState("debt"); const [amount, setAmount] = useState("");
  const [date, setDate] = useState(today()); const [due, setDue] = useState("");
  const create = async (e: FormEvent) => {
    e.preventDefault();
    const { error } = await supabase.rpc("create_debt", { p_person: person, p_kind: kind, p_amount: Number(amount), p_date: date, p_due: due || null, p_desc: null });
    if (error) alert(error.message); else { setPerson(""); setAmount(""); setDue(""); reload(); }
  };
  const [flt, setFlt] = useState("open");
  const tot = (k: string) => d.debts.filter(x => x.kind === k).reduce((a, x) => a + Number(x.remaining), 0);
  const nOpen = d.debts.filter(x => x.status === "open").length;
  const nClosed = d.debts.length - nOpen;
  const block = (title: string, k: string, color: string) => {
    const list = d.debts.filter(x => x.kind === k && x.status === flt)
      .sort((a, b) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999"));
    return (
      <div className="space-y-3">
        <div className="flex justify-between items-baseline"><h3 className="font-semibold">{title}</h3><b className={color}>{ar(tot(k))}</b></div>
        {list.map(x => <DebtCard key={x.id} x={x} d={d} reload={reload} />)}
        {!list.length && <p className={sub}>{flt === "open" ? "Rien en cours." : "Aucune finalisée."}</p>}
      </div>
    );
  };
  return (
    <>
      <h2 className="text-2xl font-bold">Dettes et créances</h2>
      <form onSubmit={create} className={`${card} grid grid-cols-2 md:grid-cols-5 gap-2`}>
        <input className={inp} placeholder="Nom de la personne" value={person} onChange={e => setPerson(e.target.value)} required />
        <select className={inp} value={kind} onChange={e => setKind(e.target.value)}>
          <option value="debt">J’ai emprunté</option><option value="receivable">J’ai prêté</option>
        </select>
        <input className={inp} type="number" min="1" step="any" placeholder="Montant (Ar)" value={amount} onChange={e => setAmount(e.target.value)} required />
        <input className={inp} type="date" value={date} onChange={e => setDate(e.target.value)} required />
        <input className={inp} type="date" title="Échéance" value={due} onChange={e => setDue(e.target.value)} />
        <button className={`${btn} col-span-2 md:col-span-5`}>Ajouter</button>
      </form>
      <Tabs items={[["open", `En cours (${nOpen})`], ["closed", `Finalisées (${nClosed})`]]} value={flt} onChange={setFlt} />
      <div className="grid md:grid-cols-2 gap-6">
        {block("Ce que je dois", "debt", "text-neg")}
        {block("Ce qu’on me doit", "receivable", "text-pos")}
      </div>
    </>
  );
}

function DebtCard({ x, d, reload }: { x: Debt } & P) {
  const [a, setA] = useState("");
  const pct = Math.min(100, Number(x.paid) / Number(x.initial_amount) * 100);
  const pay = async () => {
    const n = Number(a); if (!(n > 0)) return;
    if (n > x.remaining) { alert(`Le montant dépasse le reste dû (${ar(x.remaining)}).`); return; }
    const type = x.kind === "debt" ? "debt_repayment" : "repayment_received";
    if (await addTx(d.sum.account_id, { type, amount: n, date: today(), description: x.person_name, debt_id: x.id })) { setA(""); reload(); }
  };
  const del = async () => {
    if (!confirm("Supprimer cette dette/créance et tous ses remboursements ?")) return;
    await supabase.from("transactions").delete().eq("debt_id", x.id);
    await supabase.from("debts").delete().eq("id", x.id); reload();
  };
  const closed = x.status === "closed";
  return (
    <div className={`${card} ${closed ? "opacity-60" : ""}`}>
      <div className="flex justify-between gap-2">
        <div><div className="font-semibold">{x.person_name} <T>{closed && "✅"}</T></div>
          <div className={sub}>{x.due_date ? `Échéance : ${x.due_date}` : "Sans échéance"}</div></div>
        <button className="text-mute" onClick={del}><T>{"✕"}</T></button>
      </div>
      <div className="h-2 bg-night rounded-full my-3 overflow-hidden"><div className="h-2 bg-soft bar-fill" style={{ width: `${pct}%` }} /></div>
      <div className="flex justify-between text-sm"><span>Reste : <b>{ar(x.remaining)}</b></span><span className={sub}>sur {ar(x.initial_amount)}</span></div>
      {!closed && (
        <div className="flex gap-2 mt-3">
          <input className={inp} type="number" min="1" step="any" placeholder="Montant (Ar)" value={a} onChange={e => setA(e.target.value)} />
          <button className={btn2} onClick={() => setA(String(x.remaining))}>Tout</button>
          <button className={btn} onClick={pay}>{x.kind === "debt" ? "Payer" : "Reçu"}</button>
        </div>)}
    </div>
  );
}

function ModifTab({ d, reload }: P) {
  const [q, setQ] = useState(""); const [ft, setFt] = useState(""); const [from, setFrom] = useState(""); const [to, setTo] = useState("");
  const [ed, setEd] = useState<Tx | null>(null);
  const list = d.txs.filter(t => (!ft || t.type === ft) && (!from || t.date >= from) && (!to || t.date <= to)
    && (!q || `${t.description ?? ""} ${t.categories?.name ?? ""}`.toLowerCase().includes(q.toLowerCase())));
  const del = async (t: Tx) => {
    if (t.type === "loan_received" || t.type === "loan_given") { alert("Cette opération est liée à une dette : supprimez la dette depuis l’onglet Dettes."); return; }
    if (t.type === "savings_deposit") {
      const g = d.goals.find(x => x.id === t.savings_goal_id);
      if (g && Number(g.saved) - Number(t.amount) < 0) { alert("Annulation impossible : des retraits ont déjà été faits sur ce projet. Annulez d’abord ces retraits."); return; }
    }
    if ((t.type === "momo_deposit" || t.type === "momo_topup") && t.momo_wallet && (d.momo[t.momo_wallet] ?? 0) - Number(t.amount) < 0) { alert("Annulation impossible : des retraits Mobile Money ont déjà été faits. Annulez d’abord ces retraits."); return; }
    if (!confirm(`Annuler cette transaction de ${ar(t.amount)} ?\nLe solde sera recalculé.`)) return;
    const { error } = await supabase.from("transactions").delete().eq("id", t.id);
    if (error) alert(error.message); else reload();
  };
  return (
    <>
      <p className={sub}><T>{"Modifiez (✏️) ou annulez (✕) vos opérations. Les soldes, projets et dettes sont recalculés automatiquement."}</T></p>
      <div className={`${card} grid grid-cols-2 md:grid-cols-4 gap-2`}>
        <input className={`${inp} col-span-2 md:col-span-1`} placeholder="Rechercher…" value={q} onChange={e => setQ(e.target.value)} />
        <select className={`${inp} col-span-2 md:col-span-1`} value={ft} onChange={e => setFt(e.target.value)}>
          <option value="">Tous les types</option>
          {Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v[0]}</option>)}
        </select>
        <label className={sub}>Du<input className={inp} type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
        <label className={sub}>Au<input className={inp} type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
      </div>
      <div className={card}>
        <div className={`${sub} mb-1`}>{list.length} opération{list.length > 1 ? "s" : ""}{list.length > 200 ? " (200 premières affichées)" : ""}</div>
        <Grouped list={list.slice(0, 200)} render={t => <TxRow key={t.id} t={t} onEdit={() => setEd(t)} onDel={() => del(t)} />} />
        {!list.length && <p className={sub}>Aucune opération.</p>}
      </div>
      {ed && <EditModal t={ed} d={d} reload={reload} onClose={() => setEd(null)} />}
    </>
  );
}

function EditModal({ t, d, reload, onClose }: { t: Tx; onClose: () => void } & P) {
  const [amount, setAmount] = useState(String(t.amount)); const [date, setDate] = useState(t.date);
  const [desc, setDesc] = useState(t.description ?? ""); const [cat, setCat] = useState(t.category_id ?? "");
  const [pm, setPm] = useState(t.payment_method ?? ""); const [com, setCom] = useState(t.comment ?? "");
  const [incl, setIncl] = useState(!t.exclude_from_budget);
  const [fee, setFee] = useState(String(t.fee ?? 0));
  const isCat = t.type === "income" || t.type === "expense" || t.type === "savings_spend";
  const loan = t.type === "loan_received" || t.type === "loan_given";
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const n = Number(amount); const diff = n - Number(t.amount);
    const g = d.goals.find(x => x.id === t.savings_goal_id);
    const x = d.debts.find(z => z.id === t.debt_id);
    if (t.type === "savings_withdrawal" && g && diff > Number(g.saved)) { alert("Retrait supérieur à l’épargne du projet."); return; }
    if (t.type === "savings_deposit" && g && Number(g.saved) + diff < 0) { alert("Modification impossible : l’épargne du projet deviendrait négative."); return; }
    if ((t.type === "debt_repayment" || t.type === "repayment_received") && x && diff > Number(x.remaining)) { alert(`Le montant dépasse le reste dû (${ar(x.remaining)}).`); return; }
    const wb = t.momo_wallet ? d.momo[t.momo_wallet] ?? 0 : 0;
    if (t.type === "momo_withdrawal" && diff + (Number(fee) || 0) - Number(t.fee ?? 0) > wb) { alert("Retrait supérieur au solde du portefeuille."); return; }
    if ((t.type === "momo_deposit" || t.type === "momo_topup") && wb + diff < 0) { alert("Modification impossible : le solde du portefeuille deviendrait négatif."); return; }
    if (loan && x && n < Number(x.paid)) { alert(`Le montant ne peut pas être inférieur aux remboursements déjà faits (${ar(x.paid)}).`); return; }
    const { error } = await supabase.from("transactions").update({
      amount: n, date, description: desc || null, payment_method: pm || null, comment: com || null, ...(isCat ? { category_id: cat } : {}), ...(t.type === "expense" || t.type === "savings_spend" ? { exclude_from_budget: !incl } : {}), ...(t.type === "momo_withdrawal" ? { fee: Number(fee) || 0 } : {}),
    }).eq("id", t.id);
    if (error) { alert(error.message); return; }
    if (loan && t.debt_id) await supabase.from("debts").update({ initial_amount: n, debt_date: date }).eq("id", t.debt_id);
    onClose(); reload();
  };
  const catList = d.cats.filter(c => c.kind === (t.type === "income" ? "income" : "expense"));
  return createPortal(
    <div className="fixed inset-0 z-50 backdrop-blur-sm bg-black/60 flex items-end md:items-center justify-center md:p-4" onClick={onClose}>
      <form onSubmit={save} onClick={e => e.stopPropagation()} className={`${card} w-full max-w-md rounded-b-none md:rounded-b-2xl space-y-3 max-h-[90vh] overflow-y-auto`}>
        <div className="flex justify-between items-center">
          <h3 className="font-semibold">Modifier : {TYPES[t.type][0]}</h3>
          <button type="button" className="text-mute" onClick={onClose}><T>{"✕"}</T></button>
        </div>
        <label className={sub}>Montant (Ar)<input className={inp} type="number" min="1" step="any" value={amount} onChange={e => setAmount(e.target.value)} required /></label>
        <label className={sub}>Date<input className={inp} type="date" value={date} onChange={e => setDate(e.target.value)} required /></label>
        {isCat && <label className={sub}>Catégorie<select className={inp} value={cat} onChange={e => setCat(e.target.value)}>{catList.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
        <label className={sub}>Description<input className={inp} value={desc} onChange={e => setDesc(e.target.value)} /></label>
        <label className={sub}>Moyen de paiement<input className={inp} placeholder="Espèces, Mobile Money…" value={pm} onChange={e => setPm(e.target.value)} /></label>
        <label className={sub}>Commentaire<input className={inp} value={com} onChange={e => setCom(e.target.value)} /></label>
        {(t.type === "expense" || t.type === "savings_spend") && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={incl} onChange={e => setIncl(e.target.checked)} /> Compter dans les budgets</label>}
        {t.type === "momo_withdrawal" && <label className={sub}>Frais de retrait (Ar)<input className={inp} type="number" min="0" step="any" value={fee} onChange={e => setFee(e.target.value)} /></label>}
        <div className="flex gap-2 pb-[env(safe-area-inset-bottom)]">
          <button type="button" className={`${btn2} flex-1`} onClick={onClose}>Fermer</button>
          <button className={`${btn} flex-1`}>Enregistrer</button>
        </div>
      </form>
    </div>
  , document.body);
}

function budgetStats(d: Data, m = today().slice(0, 7)) {
  const spentBy: Record<string, number> = {}; let total = 0;
  d.txs.filter(t => (t.type === "expense" || t.type === "savings_spend") && !t.exclude_from_budget && t.date.slice(0, 7) === m).forEach(t => {
    total += Number(t.amount); const k = t.category_id ?? ""; spentBy[k] = (spentBy[k] ?? 0) + Number(t.amount);
  });
  const rows = d.budgets.map(b => {
    const spent = b.category_id ? spentBy[b.category_id] ?? 0 : total; const limit = Number(b.amount);
    return { id: b.id, name: b.category_id ? d.cats.find(c => c.id === b.category_id)?.name ?? "Catégorie" : "Budget global", spent, limit, pct: spent / limit * 100 };
  });
  return { rows, total, spentBy };
}

function Alerts({ d }: { d: Data }) {
  const over = budgetStats(d).rows.filter(r => r.pct >= 75);
  const t0 = ymd(new Date(Date.now() + 3 * 86400000));
  const due = d.subs.filter(s => s.status === "active" && !s.auto_pay && s.next_due <= t0);
  if (!over.length && !due.length) return null;
  return (
    <div className={`${card} space-y-1 border border-amber-500/30`}>
      <h3 className="font-semibold"><T>{"⚠️ À surveiller"}</T></h3>
      {over.map(r => <div key={r.id} className="text-sm">Budget <b>{r.name}</b> : {Math.round(r.pct)} % utilisé ({ar(r.spent)} / {ar(r.limit)})</div>)}
      {due.map(s => <div key={s.id} className="text-sm">Abonnement <b>{s.name}</b> à payer le {s.next_due} ({ar(s.amount)})</div>)}
    </div>
  );
}

const FREQ: Record<string, string> = { weekly: "Chaque semaine", monthly: "Chaque mois", quarterly: "Chaque trimestre", yearly: "Chaque année" };

function Subs({ d, reload }: P) {
  const [name, setName] = useState(""); const [amount, setAmount] = useState("");
  const [freq, setFreq] = useState("monthly"); const [next, setNext] = useState(today()); const [auto, setAuto] = useState(false);
  const create = async (e: FormEvent) => {
    e.preventDefault();
    const nm = name.trim();
    const act = d.cats.find(c => c.kind === "expense" && c.name === nm);
    if (act && !d.subs.some(x => x.category_id === act.id)) { alert("Ce nom existe déjà comme catégorie de dépense. Choisissez un autre nom."); return; }
    const { data: ex } = await supabase.from("categories").select("id").eq("kind", "expense").eq("name", nm).maybeSingle();
    let cid = ex?.id as string | undefined;
    if (cid) await supabase.from("categories").update({ is_active: true }).eq("id", cid);
    else {
      const r = await supabase.from("categories").insert({ name: nm, kind: "expense", color: "#A78BFA" }).select("id").single();
      if (r.error) { alert(r.error.message); return; }
      cid = r.data.id as string;
    }
    const { error } = await supabase.from("recurring_expenses").insert({ name: nm, amount: Number(amount), category_id: cid, frequency: freq, next_due: next, auto_pay: auto });
    if (error) alert(error.message); else { setName(""); setAmount(""); setAuto(false); reload(); }
  };
  const upd = async (id: string, v: Record<string, unknown>) => { await supabase.from("recurring_expenses").update(v).eq("id", id); reload(); };
  const pay = async (s: Sub) => {
    const { error } = await supabase.rpc("validate_recurring_payment", { p_id: s.id, p_paid_on: today() });
    if (error) alert(error.message); else reload();
  };
  const edit = (s: Sub) => { const v = prompt("Nouveau montant (Ar)", String(s.amount)); if (v && Number(v) > 0) upd(s.id, { amount: Number(v) }); };
  const del = async (s: Sub) => {
    if (!confirm(`Supprimer l’abonnement « ${s.name} » ? Les paiements déjà faits restent dans vos transactions.`)) return;
    await supabase.from("recurring_expenses").delete().eq("id", s.id);
    if (s.categories?.name === s.name && !d.subs.some(x => x.id !== s.id && x.category_id === s.category_id))
      await supabase.from("categories").update({ is_active: false }).eq("id", s.category_id);
    reload();
  };
  const k: Record<string, number> = { weekly: 52 / 12, monthly: 1, quarterly: 1 / 3, yearly: 1 / 12 };
  const total = d.subs.filter(x => x.status === "active").reduce((a, x) => a + Number(x.amount) * k[x.frequency], 0);
  return (
    <>
      <h2 className="text-2xl font-bold">Abonnements</h2>
      <p className={sub}>Ajoutez vos propres abonnements : ils apparaissent aussi dans Transactions (Dépense, « Mes abonnements »). Coût mensuel estimé : <b className="text-fg">{ar(total)}</b></p>
      <form onSubmit={create} className={`${card} grid grid-cols-2 md:grid-cols-4 gap-2`}>
        <input className={`${inp} col-span-2 md:col-span-1`} placeholder="Nom (ex. Netflix, Internet)" value={name} onChange={e => setName(e.target.value)} required />
        <input className={inp} type="number" min="1" step="any" placeholder="Montant (Ar)" value={amount} onChange={e => setAmount(e.target.value)} required />
        <select className={inp} value={freq} onChange={e => setFreq(e.target.value)}>{Object.entries(FREQ).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <label className={sub}>Prochaine échéance<input className={inp} type="date" value={next} onChange={e => setNext(e.target.value)} required /></label>
        <label className="col-span-2 md:col-span-4 flex items-center gap-2 text-sm"><input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)} /> Paiement automatique à l’échéance</label>
        <button className={`${btn} col-span-2 md:col-span-4`}>Ajouter l’abonnement</button>
      </form>
      {d.subs.map(s => (
        <div key={s.id} className={`${card} ${s.status === "paused" ? "opacity-60" : ""}`}>
          <div className="flex justify-between gap-2">
            <div><div className="font-semibold">{s.name}</div><div className={sub}>{FREQ[s.frequency]}</div></div>
            <div className="font-semibold">{ar(s.amount)} <button className="text-mute ml-1" onClick={() => edit(s)}><T>{"✏️"}</T></button></div>
          </div>
          <div className="flex flex-wrap items-center gap-2 mt-2 text-sm">
            <span className={s.next_due <= today() && !s.auto_pay ? "text-amber-400" : sub}>Échéance : {s.next_due}</span>
            <button className="px-2 rounded bg-night" onClick={() => upd(s.id, { auto_pay: !s.auto_pay })}><T>{s.auto_pay ? "🔁 Auto" : "✋ Manuel"}</T></button>
            <div className="ml-auto flex items-center gap-2">
              {!s.auto_pay && s.status === "active" && <button className={btn} onClick={() => pay(s)}>Payer</button>}
              <button className={btn2} onClick={() => upd(s.id, { status: s.status === "active" ? "paused" : "active" })}>{s.status === "active" ? "Pause" : "Reprendre"}</button>
              <button className="text-mute" onClick={() => del(s)}><T>{"✕"}</T></button>
            </div>
          </div>
        </div>))}
      {!d.subs.length && <p className={sub}>Aucun abonnement pour le moment. Ajoutez le premier ci-dessus.</p>}
    </>
  );
}

function BudgetRow({ label, spent, limit, txs, onSave }: { label: string; spent: number; limit?: number; txs: Tx[]; onSave: (v: number) => void }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(limit ? String(limit) : "");
  const pct = limit ? spent / limit * 100 : 0;
  const color = pct >= 100 ? "bg-neg" : pct >= 90 ? "bg-orange-400" : pct >= 75 ? "bg-amber-400" : "bg-pos";
  return (
    <div className={card}>
      <div role="button" className="cursor-pointer" onClick={() => setOpen(!open)}>
        <div className="flex justify-between items-center gap-2"><b>{label}</b><span className="text-mute text-sm">{open ? "▲" : "▼"}</span></div>
        {limit ? <>
          <div className="h-2 bg-night rounded-full my-2 overflow-hidden"><div className={`h-2 ${color} bar-fill`} style={{ width: `${Math.min(100, pct)}%` }} /></div>
          <div className="flex justify-between text-sm"><span className={pct >= 100 ? "text-neg" : "text-mute"}>{ar(spent)} / {ar(limit)}</span><span className={sub}>{Math.round(pct)} %</span></div>
        </> : <div className={`${sub} mt-1`}>Dépensé : {ar(spent)} · aucun budget défini</div>}
      </div>
      <T>{open && (
        <div className="mt-3 pt-3 border-t border-line space-y-3">
          {limit ? <div className={`text-sm ${pct >= 100 ? "text-neg" : "text-mute"}`}>{pct >= 100 ? `Dépassé de ${ar(spent - limit)}` : `Reste ${ar(limit - spent)}`}</div> : null}
          <div>
            <div className="text-sm font-semibold mb-1">Historique ({txs.length})</div>
            {txs.slice(0, 50).map(t => <TxRow key={t.id} t={t} />)}
            {!txs.length && <p className={sub}>Aucune dépense sur cette période.</p>}
            {txs.length > 50 && <p className={sub}>… 50 dernières affichées.</p>}
          </div>
          <div className="flex gap-2">
            <input className={inp} type="number" min="1" step="any" placeholder="Budget mensuel (Ar)" value={v} onChange={e => setV(e.target.value)} />
            <button className={btn} onClick={() => onSave(Number(v) || 0)}>{limit ? "Modifier" : "Définir"}</button>
          </div>
          <T>{limit ? <button className={`${btn2} w-full`} onClick={() => { if (confirm(`Supprimer le budget « ${label} » ?`)) { setV(""); onSave(0); } }}><T>{"🗑 Supprimer le budget"}</T></button> : null}</T>
        </div>)}</T>
    </div>
  );
}

function Budgets({ d, reload }: P) {
  const [month, setMonth] = useState(today().slice(0, 7));
  const { total, spentBy } = budgetStats(d, month);
  const shift = (m: string, n: number) => { const [y, mo] = m.split("-").map(Number); return ymd(new Date(y, mo - 1 + n, 1)).slice(0, 7); };
  const first = ["Alimentation", "Transport"];
  const rank = (n: string) => first.includes(n) ? first.indexOf(n) : n.startsWith("Autres") ? 99 : 50;
  const cats = d.cats.filter(c => c.kind === "expense" && !d.subs.some(x => x.category_id === c.id));
  const lim = (cid: string | null) => d.budgets.find(b => b.category_id === cid);
  const [sel, setSel] = useState(""); const [newName, setNewName] = useState(""); const [amt, setAmt] = useState("");

  const save = async (cid: string | null, v: number) => {
    const ex = lim(cid); let err: { message: string } | null = null;
    if (ex && !(v > 0)) err = (await supabase.from("budgets").delete().eq("id", ex.id)).error;
    else if (ex) err = (await supabase.from("budgets").update({ amount: v }).eq("id", ex.id)).error;
    else if (v > 0) err = (await supabase.from("budgets").insert({ category_id: cid, amount: v })).error;
    if (err) alert(err.message); else reload();
  };

  const opts = [
    ...(lim(null) ? [] : [{ v: "global", l: "Toutes les dépenses (budget global)" }]),
    ...cats.filter(c => !lim(c.id)).sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name)).map(c => ({ v: c.id, l: c.name })),
    { v: "new", l: "➕ Nouvelle catégorie…" },
  ];
  const cur = opts.some(o => o.v === sel) ? sel : opts[0].v;

  const create = async (e: FormEvent) => {
    e.preventDefault();
    const v = Number(amt); if (!(v > 0)) return;
    let cid: string | null = null;
    if (cur === "new") {
      const nm = newName.trim(); if (!nm) return;
      const act = d.cats.find(c => c.kind === "expense" && c.name === nm);
      if (act && d.subs.some(x => x.category_id === act.id)) { alert("Ce nom est déjà utilisé par un abonnement."); return; }
      if (act && lim(act.id)) { alert("Un budget existe déjà pour cette catégorie."); return; }
      if (act) cid = act.id;
      else {
        const ex = await supabase.from("categories").select("id").eq("kind", "expense").eq("name", nm).maybeSingle();
        if (ex.data) { cid = ex.data.id as string; await supabase.from("categories").update({ is_active: true }).eq("id", cid); }
        else {
          const r = await supabase.from("categories").insert({ name: nm, kind: "expense", color: "#CDDAEA" }).select("id").single();
          if (r.error) { alert(r.error.message); return; }
          cid = r.data.id as string;
        }
      }
    } else if (cur !== "global") cid = cur;
    const { error } = await supabase.from("budgets").insert({ category_id: cid, amount: v });
    if (error) alert(error.message); else { setAmt(""); setNewName(""); setSel(""); reload(); }
  };

  const monthTx = d.txs.filter(t => (t.type === "expense" || t.type === "savings_spend") && !t.exclude_from_budget && t.date.slice(0, 7) === month);
  const rows = d.budgets.map(b => {
    const c = b.category_id ? d.cats.find(x => x.id === b.category_id) : null;
    return { key: b.id, cid: b.category_id, name: c?.name ?? "", label: b.category_id ? (c?.name ?? "Catégorie") : "Toutes les dépenses",
      spent: b.category_id ? spentBy[b.category_id] ?? 0 : total, limit: Number(b.amount),
      txs: b.category_id ? monthTx.filter(t => t.category_id === b.category_id) : monthTx };
  }).sort((a, b) => (a.cid === null ? -1 : 0) - (b.cid === null ? -1 : 0) || rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));

  return (
    <>
      <h2 className="text-2xl font-bold">Budgets</h2>
      <div className="flex items-center justify-between gap-2">
        <button className={btn2} onClick={() => setMonth(shift(month, -1))}><T>{"◀"}</T></button>
        <b className="capitalize">{new Date(Number(month.slice(0, 4)), Number(month.slice(5)) - 1, 1).toLocaleDateString("fr-FR", { month: "long", year: "numeric" })}</b>
        <button className={btn2} disabled={month >= today().slice(0, 7)} onClick={() => setMonth(shift(month, 1))}><T>{"▶"}</T></button>
      </div>
      <p className={sub}>Limites valables chaque mois (alertes à 75 %, 90 % et 100 %). Touchez un budget pour voir son historique, le modifier ou le supprimer.</p>
      <form onSubmit={create} className={`${card} grid grid-cols-2 gap-2`}>
        <h3 className="font-semibold col-span-2">Nouveau budget</h3>
        <select className={`${inp} col-span-2`} value={cur} onChange={e => setSel(e.target.value)}>{opts.map(o => <option key={o.v} value={o.v}>{o.l}</option>)}</select>
        {cur === "new" && <input className={`${inp} col-span-2`} placeholder="Nom de la nouvelle catégorie" value={newName} onChange={e => setNewName(e.target.value)} required />}
        <input className={inp} type="number" min="1" step="any" placeholder="Budget mensuel (Ar)" value={amt} onChange={e => setAmt(e.target.value)} required />
        <button className={btn}>Créer le budget</button>
      </form>
      {rows.map(r => <BudgetRow key={r.key} label={r.label} spent={r.spent} limit={r.limit} txs={r.txs} onSave={v => save(r.cid, v)} />)}
      {!rows.length && <p className={sub}>Aucun budget pour le moment. Créez le premier ci-dessus.</p>}
    </>
  );
}

function CloseModal({ g, d, reload, onClose }: { g: Goal; onClose: () => void } & P) {
  const saved = Number(g.saved);
  const [mode, setMode] = useState("return"); const [cat, setCat] = useState(""); const [ded, setDed] = useState(true);
  const exp = d.cats.filter(c => c.kind === "expense" && !d.subs.some(x => x.category_id === c.id));
  const def = exp.find(c => c.name === "Projets")?.id ?? exp[0]?.id;
  const go = async (e: FormEvent) => {
    e.preventDefault();
    const acc = d.sum.account_id; const rows: Record<string, unknown>[] = [];
    if (saved > 0) {
      if (mode === "spend") rows.push({ account_id: acc, type: "savings_spend", amount: saved, date: today(), description: `Projet réalisé : ${g.name}`, savings_goal_id: g.id, category_id: cat || def, exclude_from_budget: !ded });
      else rows.push({ account_id: acc, type: "savings_withdrawal", amount: saved, date: today(), description: `Clôture : ${g.name}`, savings_goal_id: g.id });
    }
    if (rows.length) { const { error } = await supabase.from("transactions").insert(rows); if (error) { alert(error.message); return; } }
    const { error } = await supabase.from("savings_goals").update({ status: "archived", auto_deposit: false }).eq("id", g.id);
    if (error) alert(error.message); else { onClose(); reload(); }
  };
  return createPortal(
    <div className="fixed inset-0 z-50 backdrop-blur-sm bg-black/60 flex items-end md:items-center justify-center md:p-4" onClick={onClose}>
      <form onSubmit={go} onClick={e => e.stopPropagation()} className={`${card} w-full max-w-md rounded-b-none md:rounded-b-2xl space-y-3 max-h-[90vh] overflow-y-auto`}>
        <div className="flex justify-between items-center"><h3 className="font-semibold">Clôturer « {g.name} »</h3><button type="button" className="text-mute" onClick={onClose}><T>{"✕"}</T></button></div>
        {saved > 0 ? <>
          <p className={sub}>Ce projet contient <b className="text-fg">{ar(saved)}</b>. Que faire de cet argent ?</p>
          <label className="flex gap-2 items-start text-sm"><input type="radio" checked={mode === "return"} onChange={() => setMode("return")} className="mt-1" />
            <span><b>Le remettre dans mon solde disponible</b><br /><span className={sub}>Retrait d’épargne : le solde augmente de {ar(saved)}.</span></span></label>
          <label className="flex gap-2 items-start text-sm"><input type="radio" checked={mode === "spend"} onChange={() => setMode("spend")} className="mt-1" />
            <span><b>L’utiliser : le projet est réalisé</b><br /><span className={sub}>Une seule transaction « dépense via un projet » : l’argent sort de votre patrimoine, sans toucher à votre solde disponible.</span></span></label>
          {mode === "spend" && <>
            <select className={inp} value={cat || def} onChange={e => setCat(e.target.value)}>{exp.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            <label className="flex gap-2 items-start text-sm"><input type="checkbox" checked={ded} onChange={e => setDed(e.target.checked)} className="mt-1" />
              <span><b>Déduire du budget « {exp.find(c => c.id === (cat || def))?.name ?? "Projets"} »</b><br /><span className={sub}>{ded ? "Cette dépense sera comptée dans le budget du mois." : "Cette dépense ne sera comptée dans aucun budget (elle reste dans vos dépenses et votre solde)."}</span></span></label>
          </>}
        </> : <p className={sub}>Ce projet est vide : il sera simplement clôturé.</p>}
        <p className={sub}>Le projet disparaît de la liste ; son historique reste dans l’onglet Data.</p>
        <div className="flex gap-2 pb-[env(safe-area-inset-bottom)]">
          <button type="button" className={`${btn2} flex-1`} onClick={onClose}>Annuler</button>
          <button className={`${btn} flex-1`}>Clôturer</button>
        </div>
      </form>
    </div>
  , document.body);
}

function Bars({ title, data, unit }: { title: string; data: { k: string; l: string; r: number; e: number }[]; unit: string }) {
  const mx = Math.max(1, ...data.flatMap(x => [x.r, x.e]));
  const cur = data[data.length - 1];
  return (
    <div className={card}>
      <div className="flex justify-between items-baseline gap-2 mb-3">
        <h3 className="font-semibold">{title}</h3>
        <span className="text-xs text-mute whitespace-nowrap"><span className="text-pos">●</span> Revenus <span className="text-neg">●</span> Dépenses</span>
      </div>
      <div className="flex items-end gap-2 h-36">
        {data.map(x => (
          <div key={x.k} className="flex-1 flex flex-col items-center gap-1 h-full justify-end" title={`${x.l} : revenus ${ar(x.r)} · dépenses ${ar(x.e)}`}>
            <div className="flex items-end gap-1 w-full justify-center h-full">
              <div className="w-1/2 bg-pos rounded-t" style={{ height: `${x.r / mx * 100}%`, minHeight: x.r ? 3 : 0 }} />
              <div className="w-1/2 bg-neg rounded-t" style={{ height: `${x.e / mx * 100}%`, minHeight: x.e ? 3 : 0 }} />
            </div>
            <span className="text-xs text-mute">{x.l}</span>
          </div>))}
      </div>
      <div className="text-sm mt-3">{unit} : <b className="text-pos">+{ar(cur.r)}</b> · <b className="text-neg">−{ar(cur.e)}</b></div>
    </div>
  );
}

function ClosedGoalCard({ g, d, reload }: { g: Goal } & P) {
  const [open, setOpen] = useState(false);
  const mine = d.txs.filter(t => t.savings_goal_id === g.id);
  const deposited = mine.filter(t => t.type === "savings_deposit").reduce((a, t) => a + Number(t.amount), 0);
  const closing = mine.find(t => t.type === "savings_spend" || (t.type === "savings_withdrawal" && (t.description ?? "").startsWith("Clôture")));
  const spent = mine.some(t => t.type === "savings_spend") || d.txs.some(t => t.type === "expense" && t.description === `Projet réalisé : ${g.name}`);
  const pct = Math.min(100, deposited / Number(g.target_amount) * 100);
  const reopen = async () => {
    if (!confirm(`Rouvrir le projet « ${g.name} » ? Il redeviendra un projet en cours, avec 0 Ar d’épargne.`)) return;
    const { error } = await supabase.from("savings_goals").update({ status: "active" }).eq("id", g.id);
    if (error) alert(error.message); else reload();
  };
  return (
    <div className={`${card} opacity-90`}>
      <div role="button" className="cursor-pointer" onClick={() => setOpen(!open)}>
        <div className="flex justify-between items-center gap-2">
          <div className="font-semibold">{g.name}<T>{" ✅"}</T></div>
          <span className="text-mute text-sm">{open ? "▲" : "▼"}</span>
        </div>
        <div className="h-3 bg-night rounded-full my-3 overflow-hidden"><div className="h-3 bg-steel bar-fill" style={{ width: `${pct}%` }} /></div>
        <div className="flex justify-between text-sm"><b>{ar(deposited)}</b><span className={sub}>versés sur {ar(g.target_amount)} · {Math.round(pct)} %</span></div>
      </div>
      <T>{open && (
        <div className="mt-3 pt-3 border-t border-line space-y-2 text-sm">
          <div className={sub}>Clôturé le : <b className="text-fg">{closing?.date ?? "—"}</b></div>
          <div className={sub}>Issue : <b className="text-fg">{spent ? "argent utilisé (projet réalisé)" : closing ? "argent remis dans le solde" : "projet vide"}</b></div>
          <div className={sub}>{g.deadline ? `Date limite : ${g.deadline}` : "Sans date limite"}</div>
          <button className={`${btn2} w-full mt-2`} onClick={reopen}><T>{"↩ Rouvrir le projet"}</T></button>
        </div>)}</T>
    </div>
  );
}

function DataTab(p: P) {
  const enfant = useEnfant();
  const [sec, setSec] = useState("dash");
  return (
    <>
      <h2 className="text-2xl font-bold">Data</h2>
      <Tabs sticky items={([["dash", "📈 Dashboard"], ["edit", "✏️ Modification"], ["set", "⚙️ Paramètres"]] as [string, string][]).filter(([k]) => !enfant || k !== "edit") as never} value={sec} onChange={setSec} />
      {sec === "dash" ? <DataDash {...p} /> : sec === "edit" && !enfant ? <ModifTab {...p} /> : <Settings {...p} />}
    </>
  );
}

const COL = { acc: "#B67A42", soft: "#F0D5AF", steel: "#647789", grid: "#2E4660", mute: "#93A3B3" };
const isExp = (t: Tx) => t.type === "expense" || t.type === "savings_spend";
const addDays = (x: Date, n: number) => new Date(x.getFullYear(), x.getMonth(), x.getDate() + n);
const dpct = (a: number, b: number) => b > 0 ? Math.round((a - b) / b * 100) : null;
const Delta = ({ v }: { v: number | null }) => v === null ? <span className="text-mute">—</span>
  : <span className={v > 0 ? "text-neg" : "text-pos"}>{v > 0 ? "▲ +" : v < 0 ? "▼ −" : "= "}{Math.abs(v)} %</span>;
const tip = { contentStyle: { background: "#1E3350", border: "1px solid #2E4660", borderRadius: 8, color: "#F6E9D2" }, labelStyle: { color: "#F0D5AF" },
  formatter: (v: unknown) => v == null ? "—" : ar(Number(v)) };
const ytick = (v: number) => v >= 1000 ? `${Math.round(v / 1000)}k` : String(v);

function DataDash({ d }: P) {
  const [mode, setMode] = useState<"week" | "month">("week");
  const now = new Date(); const t0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const daily: Record<string, number> = {}; const rev: Record<string, number> = {};
  d.txs.forEach(t => {
    if (isExp(t)) daily[t.date] = (daily[t.date] ?? 0) + Number(t.amount);
    else if (t.type === "income") rev[t.date] = (rev[t.date] ?? 0) + Number(t.amount);
  });
  const start = (off: number) => mode === "week"
    ? addDays(t0, -((t0.getDay() + 6) % 7) - 7 * off)
    : new Date(t0.getFullYear(), t0.getMonth() - off, 1);
  const len = (off: number) => mode === "week" ? 7 : new Date(start(off).getFullYear(), start(off).getMonth() + 1, 0).getDate();
  const idx = mode === "week" ? (t0.getDay() + 6) % 7 : t0.getDate() - 1;
  const L = mode === "week" ? 7 : 31;
  const sumTo = (m: Record<string, number>, off: number, to: number) => {
    let s = 0; for (let i = 0; i <= to && i < len(off); i++) s += m[ymd(addDays(start(off), i))] ?? 0; return s;
  };
  const cum = (off: number) => { let s = 0; return Array.from({ length: L }, (_, i): number | null => {
    if (i >= len(off) || (off === 0 && i > idx)) return null;
    s += daily[ymd(addDays(start(off), i))] ?? 0; return s; }); };
  const day = (off: number) => Array.from({ length: L }, (_, i): number | null =>
    (i >= len(off) || (off === 0 && i > idx)) ? null : daily[ymd(addDays(start(off), i))] ?? 0);
  const c0 = cum(0), c1 = cum(1), d0 = day(0), d1 = day(1), olds = [1, 2, 3, 4].map(day);
  const days = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];
  const line = Array.from({ length: L }, (_, i) => {
    const v = olds.map(c => c[i]).filter((x): x is number => x !== null);
    return { x: mode === "week" ? days[i] : String(i + 1), cur: d0[i], prev: d1[i], avg: v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null };
  });
  const trend0 = Array.from({ length: 12 }, (_, k) => {
    const off = 11 - k, st = start(off);
    return { x: mode === "week" ? st.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" }) : st.toLocaleDateString("fr-FR", { month: "short" }),
      dep: sumTo(daily, off, off === 0 ? idx : len(off) - 1) };
  });
  const mean = Math.round(trend0.slice(0, -1).reduce((a, b) => a + b.dep, 0) / 11);
  const trend = trend0.map(r => ({ ...r, avg: mean }));

  const curTot = c0[idx] ?? 0; const prevSame = c1[Math.min(idx, len(1) - 1)] ?? 0;
  const perDay = curTot / (idx + 1);
  const net = sumTo(rev, 0, idx) - curTot;
  const a0 = ymd(start(0)), b0 = ymd(t0);
  const big = d.txs.filter(t => isExp(t) && t.date >= a0 && t.date <= b0).sort((a, b) => Number(b.amount) - Number(a.amount))[0];
  const catSum = (off: number) => {
    const a = ymd(start(off)), b = ymd(addDays(start(off), Math.min(idx, len(off) - 1))); const m: Record<string, number> = {};
    d.txs.filter(t => isExp(t) && t.date >= a && t.date <= b).forEach(t => { const k = t.categories?.name ?? "Autres"; m[k] = (m[k] ?? 0) + Number(t.amount); });
    return m;
  };
  const cc = catSum(0), cp = catSum(1);
  const cats = Object.keys({ ...cc, ...cp }).map(k => ({ k, v: cc[k] ?? 0, p: cp[k] ?? 0 })).sort((a, b) => b.v - a.v || b.p - a.p).slice(0, 8);
  const cmax = Math.max(1, ...cats.flatMap(c => [c.v, c.p]));
  const curL = mode === "week" ? "Cette semaine" : "Ce mois";
  const prevL = mode === "week" ? "Semaine précédente" : start(1).toLocaleDateString("fr-FR", { month: "long" });
  const kpi = (l: string, v: string, extra: React.ReactNode, c = "") => <div className={card}><div className={sub}><T>{l}</T></div><div className={`text-lg font-bold ${c}`}>{v}</div><div className="text-xs mt-1">{extra}</div></div>;
  const legend = (items: [string, string][]) => <div className="flex flex-wrap gap-3 text-xs text-mute mb-2">{items.map(([c, l]) => <span key={l}><span style={{ color: c }}>●</span> <T>{l}</T></span>)}</div>;

  return (
    <>
      <Tabs items={[["week", "Par semaine"], ["month", "Par mois"]]} value={mode} onChange={k => setMode(k as "week" | "month")} />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {kpi(`Dépensé · ${curL.toLowerCase()}`, ar(curTot), <><Delta v={dpct(curTot, prevSame)} /> <span className="text-mute">vs même point précédent</span></>)}
        {kpi("Moyenne par jour", ar(perDay), <span className="text-mute">Projection fin de période : {ar(perDay * len(0))}</span>)}
        {kpi("Revenus − dépenses", ar(net), <span className="text-mute">{curL.toLowerCase()}</span>, net < 0 ? "text-neg" : "text-pos")}
        {kpi("Plus grosse dépense", big ? ar(big.amount) : "—", <span className="text-mute">{big ? (big.description || big.categories?.name || "") : "Aucune"}</span>)}
      </div>
      <WeekLines d={d} />
      <div className={card}>
        <h3 className="font-semibold mb-1">Évolution des dépenses ({mode === "week" ? "12 semaines" : "12 mois"})</h3>
        {legend([[COL.acc, "Dépenses"], [COL.steel, "Moyenne"]])}
        <div className="h-56"><ResponsiveContainer width="100%" height="100%">
          <LineChart data={trend} margin={{ top: 5, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid stroke={COL.grid} strokeDasharray="3 3" />
            <XAxis dataKey="x" stroke={COL.mute} tick={{ fontSize: 11 }} interval="preserveStartEnd" />
            <YAxis stroke={COL.mute} tick={{ fontSize: 11 }} width={40} tickFormatter={ytick} />
            <Tooltip {...tip} />
            <Line type="monotone" dataKey="dep" name="Dépenses" stroke={COL.acc} strokeWidth={3} dot={{ r: 3 }} />
            <Line type="monotone" dataKey="avg" name="Moyenne" stroke={COL.steel} strokeWidth={2} strokeDasharray="5 4" dot={false} />
          </LineChart></ResponsiveContainer></div>
      </div>
      <div className={card}>
        <h3 className="font-semibold mb-1">Catégories : {curL.toLowerCase()} vs {prevL.toLowerCase()} (même durée)</h3>
        {legend([[COL.acc, curL], [COL.steel, prevL]])}
        {cats.map(c => (
          <div key={c.k} className="mb-3">
            <div className="flex justify-between text-sm gap-2"><span className="truncate">{c.k}</span><span><b>{ar(c.v)}</b> <span className="text-mute text-xs">/ {ar(c.p)}</span> <Delta v={dpct(c.v, c.p)} /></span></div>
            <div className="h-2 bg-night rounded mt-1"><div className="h-2 rounded bg-accent bar-fill" style={{ width: `${c.v / cmax * 100}%` }} /></div>
            <div className="h-1.5 bg-night rounded mt-1"><div className="h-1.5 rounded bg-steel bar-fill" style={{ width: `${c.p / cmax * 100}%` }} /></div>
          </div>))}
        {!cats.length && <p className={sub}>Aucune dépense sur ces périodes.</p>}
      </div>
    </>
  );
}

const WALLETS: Record<string, string> = {};
const WICON: Record<string, string> = {};
function syncWallets(ws: Wallet[]) {
  Object.keys(WALLETS).forEach(k => { delete WALLETS[k]; delete WICON[k]; });
  ws.forEach(x => { WALLETS[x.id] = x.name; WICON[x.id] = x.icon || "👛"; });
}
const WKINDS: Record<string, string> = { mobile_money: "Mobile Money", bank: "Banque", cash: "Espèces", other: "Autre" };
const WEMOJI = ["🟠", "🟡", "🔵", "🟢", "🔴", "🟣", "🏦", "💳", "💵", "👛", "📱", "🪙"];

function WalletModal({ x, onClose, onDone }: { x: Wallet; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(x.name); const [icon, setIcon] = useState(x.icon ?? ""); const [kind, setKind] = useState(x.kind);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const nm = name.trim(); if (!nm) return;
    const { error } = await supabase.from("wallets").update({ name: nm, icon: icon || null, kind }).eq("id", x.id);
    if (error) alert(error.code === "23505" ? "Un portefeuille porte déjà ce nom." : error.message); else { pushToast("✓ Portefeuille modifié"); onDone(); onClose(); }
  };
  return createPortal(
    <div className="fixed inset-0 z-50 backdrop-blur-sm bg-black/60 flex items-end md:items-center justify-center md:p-4" onClick={onClose}>
      <form onSubmit={save} onClick={e => e.stopPropagation()} className={`${card} sheet w-full max-w-md rounded-b-none md:rounded-b-2xl space-y-4 max-h-[92vh] overflow-y-auto`}>
        <div className="flex justify-between items-center"><h3 className="font-semibold">Modifier le portefeuille</h3><button type="button" className="text-mute" onClick={onClose}><T>{"✕"}</T></button></div>
        <input className={inp} value={name} onChange={e => setName(e.target.value)} required />
        <select className={inp} value={kind} onChange={e => setKind(e.target.value)}>{Object.entries(WKINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <div className="flex flex-wrap gap-1.5">{WEMOJI.map(i => <button type="button" key={i} onClick={() => setIcon(icon === i ? "" : i)} className={`w-9 h-9 rounded-xl text-lg ${icon === i ? "pill-on" : "pill"}`}><T>{i}</T></button>)}</div>
        <div className="flex gap-2"><button type="button" className={`${btn2} flex-1`} onClick={onClose}>Annuler</button><button className={`${btn} flex-1`}>Enregistrer</button></div>
      </form>
    </div>
  , document.body);
}

function MobileMoney({ d, reload }: P) {
  const active = d.wallets.filter(x => x.is_active);
  const [w, setW] = useState(""); const [op, setOp] = useState("add"); const [amount, setAmount] = useState(""); const [fee, setFee] = useState("");
  const [date, setDate] = useState(today()); const [cash, setCash] = useState(true); const [desc, setDesc] = useState("");
  const [wn, setWn] = useState(""); const [wi, setWi] = useState(""); const [wk, setWk] = useState("mobile_money"); const [ed, setEd] = useState<Wallet | null>(null);
  const wid = active.some(x => x.id === w) ? w : (active[0]?.id ?? "");
  const wname = (k: string) => WALLETS[k] ?? "Portefeuille";
  const bal = (k: string) => d.momo[k] ?? 0;
  const a = Number(amount) || 0; const f = op === "out" ? Number(fee) || 0 : 0;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!(a > 0) || !wid) return;
    if (op === "out" && a + f > bal(wid)) { alert(`Solde ${wname(wid)} insuffisant : il faut ${ar(a + f)} (retrait + frais) et il reste ${ar(bal(wid))}.`); return; }
    if (op === "add" && cash && a > d.sum.balance && !confirm("Votre solde disponible deviendra négatif. Continuer ?")) return;
    const type = op === "out" ? "momo_withdrawal" : cash ? "momo_deposit" : "momo_topup";
    if (await addTx(d.sum.account_id, { type, amount: a, date, momo_wallet: wid, description: desc || null, ...(op === "out" ? { fee: f } : {}) })) { setAmount(""); setFee(""); setDesc(""); reload(); }
  };
  const del = async (t: Tx) => {
    const k = t.momo_wallet ?? "";
    if (t.type !== "momo_withdrawal" && bal(k) - Number(t.amount) < 0) { alert("Annulation impossible : des retraits ont déjà été faits. Annulez d’abord ces retraits."); return; }
    if (!confirm(`Annuler cette opération de ${ar(t.amount)} ?`)) return;
    await supabase.from("transactions").delete().eq("id", t.id); reload();
  };
  const addWallet = async (e: FormEvent) => {
    e.preventDefault();
    const nm = wn.trim(); if (!nm) return;
    const { error } = await supabase.from("wallets").insert({ name: nm, icon: wi || null, kind: wk, position: d.wallets.length });
    if (error) alert(error.code === "23505" ? "Un portefeuille porte déjà ce nom." : error.message);
    else { setWn(""); setWi(""); pushToast("✓ Portefeuille ajouté"); reload(); }
  };
  const toggle = async (x: Wallet) => {
    if (x.is_active && bal(x.id) !== 0 && !confirm(`Ce portefeuille contient ${ar(bal(x.id))}. L’archiver le retire des listes, mais son solde reste compté dans votre patrimoine. Continuer ?`)) return;
    const { error } = await supabase.from("wallets").update({ is_active: !x.is_active }).eq("id", x.id);
    if (error) alert(error.message); else reload();
  };
  const delWallet = async (x: Wallet) => {
    if (!confirm(`Supprimer le portefeuille « ${x.name} » ?`)) return;
    const { error } = await supabase.from("wallets").delete().eq("id", x.id);
    if (error) alert(error.code === "23503" ? "Impossible : ce portefeuille a déjà des opérations. Archivez-le plutôt." : error.message);
    else { pushToast("✓ Portefeuille supprimé"); reload(); }
  };
  const effect = op === "out"
    ? <>Solde disponible <b className="text-pos">+{ar(a)}</b> · {wname(wid)} <b className="text-neg">−{ar(a + f)}</b>{f > 0 && <> (dont {ar(f)} de frais)</>}</>
    : cash ? <>Solde disponible <b className="text-neg">−{ar(a)}</b> · {wname(wid)} <b className="text-pos">+{ar(a)}</b></>
    : <>Solde disponible <b>inchangé</b> · {wname(wid)} <b className="text-pos">+{ar(a)}</b></>;
  const list = d.txs.filter(t => t.momo_wallet);
  const outs = list.filter(t => t.type === "momo_withdrawal");
  const feeAll = outs.reduce((x, t) => x + Number(t.fee || 0), 0);
  const feeMonth = outs.filter(t => t.date.slice(0, 7) === today().slice(0, 7)).reduce((x, t) => x + Number(t.fee || 0), 0);
  const total = Object.values(d.momo).reduce((x, y) => x + y, 0);
  return (
    <>
      <h2 className="text-2xl font-bold">Portefeuilles</h2>
      {active.length > 0 ? <>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          <T>{active.map(x => (
            <button key={x.id} type="button" onClick={() => setW(x.id)} className={`${card} text-left border ${wid === x.id ? "border-accent" : "border-transparent"}`}>
              <div className={sub}><T>{x.icon || "👛"}</T> {x.name}</div>
              <div className="text-lg font-bold">{ar(bal(x.id))}</div>
              <div className="text-[11px] text-mute">{WKINDS[x.kind]}</div>
            </button>))}</T>
        </div>
        <p className={sub}>Total des portefeuilles : <b className="text-fg">{ar(total)}</b> (compté dans votre patrimoine, pas dans le solde disponible)</p>
        <p className={sub}>Frais de retrait payés : <b className="text-fg">{ar(feeMonth)}</b> ce mois · {ar(feeAll)} au total</p>
        <form onSubmit={submit} className={`${card} grid grid-cols-2 gap-2`}>
          <select className={inp} value={wid} onChange={e => setW(e.target.value)}><T>{active.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</T></select>
          <select className={inp} value={op} onChange={e => setOp(e.target.value)}><option value="add">Ajouter de l’argent (dépôt gratuit)</option><option value="out">Retirer de l’argent</option></select>
          <input className={inp} type="number" min="1" step="any" placeholder="Montant (Ar)" value={amount} onChange={e => setAmount(e.target.value)} required />
          <input className={inp} type="date" value={date} onChange={e => setDate(e.target.value)} required />
          {op === "out" && <input className={`${inp} col-span-2`} type="number" min="0" step="any" placeholder="Frais de retrait (Ar) : laissez vide s’il n’y en a pas" value={fee} onChange={e => setFee(e.target.value)} />}
          {op === "add" && <label className="col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={cash} onChange={e => setCash(e.target.checked)} /> Retirer cette somme de mon cash (solde disponible)</label>}
          <input className={`${inp} col-span-2`} placeholder="Description (facultatif)" value={desc} onChange={e => setDesc(e.target.value)} />
          {a > 0 && <p className="col-span-2 text-sm text-mute">{effect}</p>}
          <button className={`${btn} col-span-2`}>{op === "out" ? "Retirer" : "Ajouter"}</button>
        </form>
      </> : <div className={card}><p><T>{"👛 Vous n’avez pas encore de portefeuille. Ajoutez le premier ci-dessous (Mobile Money, banque, espèces…)."}</T></p></div>}
      <div className={card}>
        <h3 className="font-semibold mb-2">Historique</h3>
        <T>{list.slice(0, 100).map(t => {
          const out = t.type === "momo_withdrawal"; const tf = Number(t.fee || 0);
          return (
            <div key={t.id} className="flex items-center gap-3 py-2 px-2 -mx-2 rounded-xl border-t border-line first:border-0 hover:bg-white/5 transition-colors">
              <div className="min-w-0 flex-1">
                <div className="truncate"><T>{WICON[t.momo_wallet ?? ""] ?? "👛"}</T> {wname(t.momo_wallet ?? "")} · {t.description || (out ? "Retrait" : "Ajout")}</div>
                <div className={sub}>{t.date} · {out ? `retiré vers le solde (+${ar(t.amount)})${tf > 0 ? ` · frais ${ar(tf)}` : ""}` : t.type === "momo_deposit" ? "ajouté depuis le cash" : "ajouté sans toucher au cash"}</div>
              </div>
              <div className={`font-semibold whitespace-nowrap ${out ? "text-neg" : "text-pos"}`}>{out ? "−" : "+"}{ar(Number(t.amount) + (out ? tf : 0))}</div>
              <button className="text-mute px-1" onClick={() => del(t)}><T>{"✕"}</T></button>
            </div>);
        })}</T>
        {!list.length && <p className={sub}>Aucune opération pour le moment.</p>}
      </div>
      <div className={`${card} space-y-3`}>
        <h3 className="font-semibold">Mes portefeuilles</h3>
        <T>{d.wallets.map(x => (
          <div key={x.id} className={`flex items-center gap-3 py-2 px-2 -mx-2 rounded-xl border-t border-line first:border-0 ${x.is_active ? "" : "opacity-60"}`}>
            <span className="text-2xl"><T>{x.icon || "👛"}</T></span>
            <div className="min-w-0 flex-1"><div className="truncate">{x.name}{x.is_active ? "" : " (archivé)"}</div><div className={sub}>{WKINDS[x.kind]} · {ar(bal(x.id))}</div></div>
            <button className="text-mute px-1" title="Modifier" onClick={() => setEd(x)}><T>{"✏️"}</T></button>
            <button className="text-mute px-1" title={x.is_active ? "Archiver" : "Réactiver"} onClick={() => toggle(x)}><T>{x.is_active ? "⏸" : "▶"}</T></button>
            <button className="text-mute px-1" title="Supprimer" onClick={() => delWallet(x)}><T>{"🗑"}</T></button>
          </div>))}</T>
        <form onSubmit={addWallet} className="grid grid-cols-2 gap-2 pt-3 border-t border-line">
          <input className={inp} placeholder="Nom (ex. Airtel Money, BOA, Espèces)" value={wn} onChange={e => setWn(e.target.value)} required />
          <select className={inp} value={wk} onChange={e => setWk(e.target.value)}>{Object.entries(WKINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <div className="col-span-2 flex flex-wrap gap-1.5">{WEMOJI.map(i => <button type="button" key={i} onClick={() => setWi(wi === i ? "" : i)} className={`w-9 h-9 rounded-xl text-lg ${wi === i ? "pill-on" : "pill"}`}><T>{i}</T></button>)}</div>
          <button className={`${btn} col-span-2`}><T>{wi || "👛"}</T> Ajouter le portefeuille</button>
        </form>
      </div>
      {ed && <WalletModal x={ed} onClose={() => setEd(null)} onDone={reload} />}
    </>
  );
}

function Count({ v }: { v: number }) {
  const [x, setX] = useState(0); const prev = useRef(0);
  useEffect(() => {
    const from = prev.current, to = Number(v) || 0, t0 = performance.now(); let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / 900); setX(from + (to - from) * (1 - Math.pow(1 - k, 3)));
      if (k < 1) raf = requestAnimationFrame(tick); else prev.current = to;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [v]);
  return <>{ar(x)}</>;
}

function Spark({ data }: { data: number[] }) {
  const w = 300, h = 56, mx = Math.max(1, ...data);
  const pts = data.map((v, i) => `${(i / (data.length - 1) * w).toFixed(1)},${(h - 4 - v / mx * (h - 12)).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-14 mt-1" preserveAspectRatio="none">
      <defs><linearGradient id="sg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#B67A42" stopOpacity=".55" /><stop offset="1" stopColor="#B67A42" stopOpacity="0" /></linearGradient></defs>
      <polygon points={`0,${h} ${pts} ${w},${h}`} fill="url(#sg)" />
      <polyline points={pts} fill="none" stroke="#F0D5AF" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

function Flask({ pct, w = 100 }: { pct: number; w?: number }) {
  const [p, setP] = useState(0);
  useEffect(() => { const t = setTimeout(() => setP(Math.min(100, Math.max(0, pct))), 80); return () => clearTimeout(t); }, [pct]);
  const id = useRef(`fl${Math.random().toString(36).slice(2, 8)}`).current;
  const depth = p * 1.24, ty = 132 - depth;
  const wave = "M0 0 Q12.5 -5 25 0 T50 0 T75 0 T100 0 T125 0 T150 0 T175 0 T200 0 V160 H0 Z";
  const body = "M40 8 H60 V40 C60 48 82 58 88 82 C94 106 80 132 50 132 C20 132 6 106 12 82 C18 58 40 48 40 40 Z";
  return (
    <svg viewBox="0 0 100 140" width={w} height={w * 1.4} className="shrink-0" style={pct >= 100 ? { filter: "drop-shadow(0 0 14px rgba(240,213,175,.65))" } : undefined}>
      <defs>
        <clipPath id={`${id}c`}><path d={body} /></clipPath>
        <linearGradient id={`${id}l`} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#F0D5AF" /><stop offset="1" stopColor="#B67A42" /></linearGradient>
      </defs>
      <path d={body} fill="rgba(240,213,175,.06)" />
      <g clipPath={`url(#${id}c)`}>
        {[25, 50, 75].map(t => <line key={t} x1="0" x2="100" y1={132 - t * 1.24} y2={132 - t * 1.24} stroke="rgba(240,213,175,.16)" strokeDasharray="3 4" />)}
        <g style={{ transform: `translateY(${ty}px)`, transition: "transform 1.6s cubic-bezier(.2,.8,.2,1)" }}>
          <g className="wave-b" opacity=".45"><path d={wave} fill={`url(#${id}l)`} /></g>
          <g className="wave-a"><path d={wave} fill={`url(#${id}l)`} /></g>
          {depth > 8 && [0, 1, 2].map(i => <circle key={i} className="bubble" cx={32 + i * 18} cy="0" r={2 + (i % 2)} fill="rgba(255,255,255,.55)" style={{ ["--d" as string]: `${Math.max(10, depth - 8)}px`, animationDelay: `${i * 0.9}s` }} />)}
        </g>
      </g>
      <path d={body} fill="none" stroke="rgba(240,213,175,.65)" strokeWidth="2" strokeLinejoin="round" />
      <path d="M22 82 C25 66 36 58 44 52" fill="none" stroke="rgba(255,255,255,.28)" strokeWidth="3" strokeLinecap="round" />
      <rect x="37" y="4" width="26" height="6" rx="3" fill="rgba(240,213,175,.65)" />
      <text x="50" y="104" textAnchor="middle" fontSize="19" fontWeight="700" fill="#F6E9D2" stroke="#152840" strokeWidth="3" paintOrder="stroke">{Math.round(pct)}%</text>
    </svg>
  );
}

type Ev = { date: string; amount: number; kind: "in" | "out"; label: string; sub: boolean; plan?: Planned };
function addMonths(x: Date, n: number) {
  const d0 = x.getDate(); const r = new Date(x.getFullYear(), x.getMonth() + n, 1);
  r.setDate(Math.min(d0, new Date(r.getFullYear(), r.getMonth() + 1, 0).getDate())); return r;
}
function nextDue(x: string, f: string) {
  const [y, m, dd] = x.split("-").map(Number); const dt = new Date(y, m - 1, dd);
  return ymd(f === "weekly" ? addDays(dt, 7) : f === "monthly" ? addMonths(dt, 1) : f === "quarterly" ? addMonths(dt, 3) : addMonths(dt, 12));
}

function Forecast({ d, reload }: P) {
  const [H, setH] = useState(60);
  const [type, setType] = useState("expense"); const [amount, setAmount] = useState(""); const [date, setDate] = useState(ymd(addDays(new Date(), 7)));
  const [cat, setCat] = useState(""); const [desc, setDesc] = useState("");
  const t = today(); const end = ymd(addDays(new Date(), H));
  const cl = d.cats.filter(c => c.kind === (type === "income" ? "income" : "expense") && !d.subs.some(x => x.category_id === c.id));
  const evs: Ev[] = [];
  d.planned.forEach(p => {
    if (p.planned_date <= end) evs.push({ date: p.planned_date < t ? t : p.planned_date, amount: Number(p.amount), kind: p.type === "income" ? "in" : "out",
      label: (p.description || d.cats.find(c => c.id === p.category_id)?.name || (p.type === "income" ? "Revenu prévu" : "Dépense prévue")) + (p.planned_date < t ? " (en retard)" : ""), sub: false, plan: p });
  });
  d.subs.filter(x => x.status === "active").forEach(x => {
    let cur = x.next_due, late = false, n = 0;
    while (cur <= end && n++ < 400) {
      if (cur < t) { if (!late) { evs.push({ date: t, amount: Number(x.amount), kind: "out", label: `${x.name} (en retard)`, sub: true }); late = true; } }
      else evs.push({ date: cur, amount: Number(x.amount), kind: "out", label: x.name, sub: true });
      cur = nextDue(cur, x.frequency);
    }
  });
  evs.sort((a, b) => a.date.localeCompare(b.date));
  const net: Record<string, number> = {}; evs.forEach(e => { net[e.date] = (net[e.date] ?? 0) + (e.kind === "in" ? e.amount : -e.amount); });
  let bal = Number(d.sum.balance), min = bal, minDate = t;
  const series = Array.from({ length: H + 1 }, (_, i) => {
    const dt = addDays(new Date(), i), dd = ymd(dt); bal += net[dd] ?? 0;
    if (bal < min) { min = bal; minDate = dd; }
    return { x: dt.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" }), bal };
  });
  const totIn = evs.filter(e => e.kind === "in").reduce((a, e) => a + e.amount, 0);
  const totOut = evs.filter(e => e.kind === "out").reduce((a, e) => a + e.amount, 0);
  const add = async (e: FormEvent) => {
    e.preventDefault();
    const { error } = await supabase.from("planned_transactions").insert({ type, amount: Number(amount), planned_date: date, category_id: cat || cl[0]?.id || null, description: desc || null });
    if (error) alert(error.message); else { setAmount(""); setDesc(""); pushToast("✓ Prévision ajoutée"); reload(); }
  };
  const realize = async (p: Planned) => {
    if (!navigator.onLine) { alert("Connexion requise pour réaliser une prévision."); return; }
    const cid = p.category_id ?? d.cats.find(c => c.kind === (p.type === "income" ? "income" : "expense"))?.id;
    if (!cid) { alert("Aucune catégorie disponible."); return; }
    if (await addTx(d.sum.account_id, { type: p.type, amount: Number(p.amount), date: t, category_id: cid, description: p.description })) {
      await supabase.from("planned_transactions").update({ status: "done" }).eq("id", p.id); reload();
    }
  };
  const drop = async (p: Planned) => { if (confirm("Supprimer cette prévision ?")) { await supabase.from("planned_transactions").update({ status: "cancelled" }).eq("id", p.id); reload(); } };
  const kpi = (l: string, v: number, c = "") => <div className={`${card} lift`}><div className={sub}><T>{l}</T></div><div className={`text-lg font-bold ${c}`}><Count v={v} /></div></div>;
  return (
    <>
      <h2 className="text-2xl font-bold"><T>{"Prévisions 🔮"}</T></h2>
      <p className={sub}>Simulation de votre solde à partir de vos revenus et dépenses prévus et de vos abonnements. Ce ne sont <b className="text-fg">pas des opérations réelles</b> : elles n’affectent pas votre solde tant que vous ne les réalisez pas.</p>
      <Tabs items={[["30", "30 jours"], ["60", "60 jours"], ["90", "90 jours"]]} value={String(H)} onChange={k => setH(Number(k))} />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {kpi("Solde actuel", Number(d.sum.balance))}
        {kpi(`Solde prévu au ${series[H].x}`, series[H].bal, series[H].bal < 0 ? "text-neg" : "")}
        {kpi("Entrées prévues", totIn, "text-pos")}
        {kpi("Sorties prévues", totOut, "text-neg")}
      </div>
      {min < 0 && <div className={`${card} border border-neg/40`}><T>{"⚠️ Votre solde pourrait devenir "}</T><b className="text-neg">négatif</b> (minimum {ar(min)}) autour du <b>{minDate}</b>.</div>}
      <div className={card}>
        <h3 className="font-semibold mb-1">Solde prévisionnel ({H} jours)</h3>
        <div className="flex flex-wrap gap-3 text-xs text-mute mb-2"><span><span style={{ color: COL.acc }}>- - -</span> Solde prévu</span><span><span className="text-neg">- - -</span> Zéro</span></div>
        <div className="h-60"><ResponsiveContainer width="100%" height="100%">
          <LineChart data={series} margin={{ top: 5, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid stroke={COL.grid} strokeDasharray="3 3" />
            <XAxis dataKey="x" stroke={COL.mute} tick={{ fontSize: 11 }} interval={Math.floor(H / 6)} />
            <YAxis stroke={COL.mute} tick={{ fontSize: 11 }} width={44} tickFormatter={ytick} />
            <Tooltip {...tip} />
            <ReferenceLine y={0} stroke="#E5736F" strokeDasharray="4 4" />
            <Line type="stepAfter" dataKey="bal" name="Solde prévu" stroke={COL.acc} strokeWidth={3} strokeDasharray="6 4" dot={false} />
          </LineChart></ResponsiveContainer></div>
      </div>
      <form onSubmit={add} className={`${card} grid grid-cols-2 md:grid-cols-4 gap-2`}>
        <h3 className="font-semibold col-span-2 md:col-span-4">Ajouter une prévision</h3>
        <select className={inp} value={type} onChange={e => { setType(e.target.value); setCat(""); }}><option value="expense">Dépense prévue</option><option value="income">Revenu prévu</option></select>
        <input className={inp} type="number" min="1" step="any" placeholder="Montant (Ar)" value={amount} onChange={e => setAmount(e.target.value)} required />
        <input className={inp} type="date" value={date} onChange={e => setDate(e.target.value)} required />
        <select className={inp} value={cat || cl[0]?.id || ""} onChange={e => setCat(e.target.value)}>{cl.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <input className={`${inp} col-span-2 md:col-span-3`} placeholder="Description (facultatif)" value={desc} onChange={e => setDesc(e.target.value)} />
        <button className={btn}>Ajouter</button>
      </form>
      <div className={card}>
        <h3 className="font-semibold mb-2">À venir ({evs.length})</h3>
        <T>{evs.slice(0, 60).map((e, i) => (
          <div key={i} className="flex items-center gap-3 py-2 px-2 -mx-2 rounded-xl border-t border-line first:border-0 hover:bg-white/5 transition-colors">
            <div className="min-w-0 flex-1">
              <div className="truncate">{e.label}</div>
              <div className={sub}>{e.date} · <T>{e.sub ? "🔁 Abonnement" : "🔮 Prévu"}</T></div>
            </div>
            <div className={`font-semibold whitespace-nowrap ${e.kind === "in" ? "text-pos" : "text-neg"}`}>{e.kind === "in" ? "+" : "−"}{ar(e.amount)}</div>
            <T>{e.plan && <><button className={btn2} onClick={() => realize(e.plan!)}><T>{"✓ Réaliser"}</T></button><button className="text-mute px-1" onClick={() => drop(e.plan!)}><T>{"✕"}</T></button></>}</T>
          </div>))}</T>
        {!evs.length && <p className={sub}>Rien de prévu sur cette période. Ajoutez une prévision ci-dessus.</p>}
      </div>
    </>
  );
}

async function fetchAll(table: string, select = "*") {
  const out: Record<string, unknown>[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from(table).select(select).order("created_at").range(from, from + 999);
    if (error || !data) throw error ?? new Error("Lecture impossible");
    out.push(...(data as unknown as Record<string, unknown>[]));
    if (data.length < 1000) break;
  }
  return out;
}
function saveFile(name: string, content: string, mime: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
const toCsv = (rows: (string | number | null | undefined)[][]) =>
  "\ufeff" + rows.map(r => r.map(c => `"${String(c ?? "").replace(/"/g, '""')}"`).join(";")).join("\r\n");

function Compte() {
  const [o, setO] = useState<"moi" | "enfants">("moi");
  return (
    <div className="space-y-4">
      <h2 className="text-2xl font-bold">Compte</h2>
      <div className="flex gap-2" role="tablist">
        {([["moi", "Mon compte"], ["enfants", "Compte enfant"]] as const).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={o === k} onClick={() => setO(k)} className={`rounded-full px-4 py-2 text-sm ${o === k ? "pill-on" : "pill"}`}>{l}</button>
        ))}
      </div>
      {o === "moi" ? <><NomParent /><Account /></> : <CaissePanel />}
    </div>
  );
}

function Account() {
  const [email, setEmail] = useState(""); const [next, setNext] = useState("");
  const [cur, setCur] = useState(""); const [pw, setPw] = useState(""); const [pw2, setPw2] = useState("");
  const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => { supabase.auth.getUser().then(({ data }) => setEmail(data.user?.email ?? "")); }, []);
  // le mot de passe actuel est vérifié avant toute modification
  const apply = async (change: () => Promise<{ error: { message: string } | null }>, ok: string) => {
    setMsg(""); setBusy(true);
    const check = await supabase.auth.signInWithPassword({ email, password: cur });
    if (check.error) setMsg("Vérification impossible : contrôlez le mot de passe actuel et la connexion.");
    else { const { error } = await change(); if (error) setMsg(error.message); else { setMsg(ok); setCur(""); setNext(""); setPw(""); setPw2(""); } }
    setBusy(false);
  };
  const changeEmail = (e: FormEvent) => { e.preventDefault(); void apply(() => supabase.auth.updateUser({ email: next }, { emailRedirectTo: location.origin + location.pathname }), "Ouvrez le ou les e-mails de confirmation (ancienne et nouvelle adresse) pour valider."); };
  const changePw = (e: FormEvent) => { e.preventDefault(); if (pw !== pw2) { setMsg("Les deux mots de passe ne correspondent pas."); return; } void apply(() => supabase.auth.updateUser({ password: pw }), "✓ Mot de passe modifié"); };
  return (
    <>
      <div className={card}><h3 className="font-semibold mb-1">Mon compte</h3><p className={sub}>Connecté : <b className="text-fg">{email || "…"}</b></p></div>
      <div className={card}><label className={sub}>Mot de passe actuel (requis pour toute modification)<input className={inp} type="password" autoComplete="current-password" value={cur} onChange={e => setCur(e.target.value)} /></label></div>
      {msg && <p role="status" className="text-sm text-accent"><T>{msg}</T></p>}
      <form onSubmit={changeEmail} className={`${card} space-y-3`}><h3 className="font-semibold">Adresse e-mail</h3>
        <input className={inp} type="email" placeholder="Nouvelle adresse e-mail" required value={next} onChange={e => setNext(e.target.value)} />
        <button className={btn} disabled={busy || !cur}>Modifier l’adresse e-mail</button></form>
      <form onSubmit={changePw} className={`${card} space-y-3`}><h3 className="font-semibold">Mot de passe</h3>
        <input className={inp} type="password" autoComplete="new-password" placeholder="Nouveau mot de passe (8 caractères minimum)" minLength={8} required value={pw} onChange={e => setPw(e.target.value)} />
        <input className={inp} type="password" autoComplete="new-password" placeholder="Confirmer le nouveau mot de passe" minLength={8} required value={pw2} onChange={e => setPw2(e.target.value)} />
        <button className={btn} disabled={busy || !cur}>Modifier le mot de passe</button></form>
      <button className={`${btn2} w-full`} onClick={() => doSignOut()}><T>{"⏻ Se déconnecter"}</T></button>
    </>
  );
}

function Settings({ d }: P) {
  const [from, setFrom] = useState(""); const [to, setTo] = useState(""); const [busy, setBusy] = useState("");
  const stamp = today();
  const run = async (k: string, fn: () => Promise<void>) => { setBusy(k); try { await fn(); pushToast("✓ Fichier téléchargé"); } catch (e) { alert((e as Error).message); } setBusy(""); };
  const effect: Record<string, number> = { income: 1, savings_withdrawal: 1, loan_received: 1, repayment_received: 1, momo_withdrawal: 1, savings_spend: 0, momo_topup: 0 };
  const exportTx = () => run("tx", async () => {
    const rows = (await fetchAll("transactions", "*, categories(name)")) as unknown as (Tx & { created_at: string })[];
    const f = rows.filter(r => (!from || r.date >= from) && (!to || r.date <= to)).sort((a, b) => a.date.localeCompare(b.date));
    saveFile(`transactions_${stamp}.csv`, toCsv([["Date", "Type", "Catégorie", "Description", "Portefeuille", "Montant (Ar)", "Effet sur le solde (Ar)", "Frais (Ar)"],
      ...f.map(r => [r.date, TYPES[r.type]?.[0] ?? r.type, r.categories?.name ?? "", r.description ?? "", r.momo_wallet ? WALLETS[r.momo_wallet] : "", r.amount, (effect[r.type] ?? -1) * Number(r.amount), r.fee ?? 0])]), "text/csv;charset=utf-8");
  });
  const exportRows = (k: string, name: string, rows: (string | number | null | undefined)[][]) => run(k, async () => saveFile(`${name}_${stamp}.csv`, toCsv(rows), "text/csv;charset=utf-8"));
  const all = [...d.goals, ...d.closed];
  const catName = (id: string | null) => d.cats.find(c => c.id === id)?.name ?? "";
  const backup = () => run("bk", async () => {
    const names = ["financial_accounts", "categories", "savings_goals", "debts", "recurring_expenses", "transactions", "budgets", "planned_transactions", "wallets"];
    const data: Record<string, unknown> = {};
    for (const n of names) data[n] = await fetchAll(n);
    saveFile(`sauvegarde_my-finance_${stamp}.json`, JSON.stringify({ app: "MY FINANCE", version: 1, exported_at: new Date().toISOString(), data }, null, 2), "application/json");
  });
  const row = (k: string, label: string, hint: string, fn: () => void) => (
    <div className="flex items-center gap-3 py-2 border-t border-line first:border-0">
      <div className="min-w-0 flex-1"><div>{label}</div><div className={sub}>{hint}</div></div>
      <button className={btn2} disabled={busy === k} onClick={fn}><T>{busy === k ? "…" : "⬇ CSV"}</T></button>
    </div>);
  return (
    <>
      <div className={card}>
        <h3 className="font-semibold mb-2">Exporter mes données (Excel / CSV)</h3>
        <div className="grid grid-cols-2 gap-2 mb-2">
          <label className={sub}>Transactions du<input className={inp} type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
          <label className={sub}>au<input className={inp} type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
        </div>
        {row("tx", "Transactions", "Toutes les opérations sur la période choisie (vide = tout)", exportTx)}
        {row("debts", "Dettes et créances", `${d.debts.length} ligne(s)`, () => exportRows("debts", "dettes_creances", [["Personne", "Type", "Montant initial", "Remboursé", "Reste", "Échéance", "Statut"],
          ...d.debts.map(x => [x.person_name, x.kind === "debt" ? "Dette" : "Créance", x.initial_amount, x.paid, x.remaining, x.due_date ?? "", x.status === "open" ? "En cours" : "Finalisée"])]))}
        {row("goals", "Projets d’épargne", `${all.length} projet(s)`, () => exportRows("goals", "projets", [["Projet", "Objectif", "Épargné", "Date limite", "Statut"],
          ...all.map(g => [g.name, g.target_amount, g.saved, g.deadline ?? "", d.closed.some(c => c.id === g.id) ? "Clôturé" : "En cours"])]))}
        {row("bud", "Budgets", `${d.budgets.length} budget(s)`, () => exportRows("bud", "budgets", [["Catégorie", "Budget mensuel (Ar)"],
          ...d.budgets.map(b => [b.category_id ? catName(b.category_id) : "Toutes les dépenses", b.amount])]))}
        {row("subs", "Abonnements", `${d.subs.length} abonnement(s)`, () => exportRows("subs", "abonnements", [["Nom", "Montant", "Fréquence", "Prochaine échéance", "Paiement", "Statut"],
          ...d.subs.map(x => [x.name, x.amount, FREQ[x.frequency], x.next_due, x.auto_pay ? "Automatique" : "Manuel", x.status === "active" ? "Actif" : "En pause"])]))}
      </div>
      <div className={card}>
        <h3 className="font-semibold mb-1">Sauvegarde complète</h3>
        <p className={sub}>Un fichier JSON avec toutes vos données (transactions, projets, dettes, budgets, abonnements, prévisions). Gardez-le en lieu sûr.</p>
        <button className={`${btn} mt-3`} disabled={busy === "bk"} onClick={backup}><T>{busy === "bk" ? "Préparation…" : "⬇ Télécharger la sauvegarde"}</T></button>
      </div>
    </>
  );
}

function Splash() {
  return <div className="min-h-screen grid place-items-center"><div className="logo-orb" style={{ width: 72, height: 72, fontSize: "1.4rem" }}>Ar</div></div>;
}

function Tabs({ items, value, onChange, sticky }: { items: [string, string][]; value: string; onChange: (k: string) => void; sticky?: boolean }) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [box, setBox] = useState({ left: 0, width: 0 });
  const sig = items.map(i => i[1]).join("|");
  useLayoutEffect(() => {
    const el = refs.current[value];
    if (el) { setBox({ left: el.offsetLeft, width: el.offsetWidth }); el.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" }); }
  }, [value, sig]);
  return (
    <div className={`tabs-wrap glass rounded-2xl p-1 overflow-x-auto ${sticky ? "sticky top-2 z-30" : ""}`}>
      <div className="relative flex w-max min-w-full gap-1">
        <span className="tab-ind" style={{ left: box.left, width: box.width }} />
        {items.map(([k, l]) => <button key={k} ref={el => { refs.current[k] = el; }} onClick={() => onChange(k)} className={`tab-btn ${value === k ? "tab-on" : ""}`}><T>{l}</T></button>)}
      </div>
    </div>
  );
}

function dayLabel(x: string) {
  if (x === today()) return "Aujourd’hui";
  const y = new Date(); y.setDate(y.getDate() - 1); if (x === ymd(y)) return "Hier";
  const [a, b, c] = x.split("-").map(Number);
  return new Date(a, b - 1, c).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
}
function Grouped({ list, render }: { list: Tx[]; render: (t: Tx) => React.ReactNode }) {
  const groups: [string, Tx[]][] = [];
  list.forEach(t => { const g = groups[groups.length - 1]; if (g && g[0] === t.date) g[1].push(t); else groups.push([t.date, [t]]); });
  return <>{groups.map(([day, items]) => {
    const net = items.reduce((a, t) => a + (t.type === "income" ? Number(t.amount) : (t.type === "expense" || t.type === "savings_spend") ? -Number(t.amount) : 0), 0);
    return (
      <div key={day} className="mb-2">
        <div className="flex justify-between text-xs text-mute uppercase tracking-wider pt-3 pb-1"><span>{dayLabel(day)}</span>{net !== 0 && <span className={net > 0 ? "text-pos" : "text-neg"}>{net > 0 ? "+" : "−"}{ar(Math.abs(net))}</span>}</div>
        {items.map(render)}
      </div>);
  })}</>;
}

function Ring({ pct, size = 76 }: { pct: number; size?: number }) {
  const r = 30, c = 2 * Math.PI * r, p = Math.min(100, Math.max(0, pct));
  const col = pct >= 100 ? "#E5736F" : pct >= 90 ? "#FB923C" : pct >= 75 ? "#FBBF24" : "#34D399";
  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg viewBox="0 0 76 76" width={size} height={size} className="-rotate-90">
        <circle cx="38" cy="38" r={r} fill="none" stroke="rgba(240,213,175,.12)" strokeWidth="7" />
        <circle className="ring" cx="38" cy="38" r={r} fill="none" stroke={col} strokeWidth="7" strokeLinecap="round" strokeDasharray={c}
          strokeDashoffset={c * (1 - p / 100)} style={{ ["--c" as string]: c, filter: `drop-shadow(0 0 6px ${col})` }} />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-sm font-bold">{Math.round(pct)}%</div>
    </div>
  );
}

function QuickAdd({ d, reload, onClose, init }: P & { onClose: () => void; init: string }) {
  const [type, setType] = useState(init); const [amount, setAmount] = useState(""); const [date, setDate] = useState(today());
  const [cat, setCat] = useState(""); const [desc, setDesc] = useState(""); const [commune, setCommune] = useState(false);
  const list = d.cats.filter(c => c.kind === type && !d.subs.some(x => x.category_id === c.id));
  const cid = cat || list[0]?.id;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!(Number(amount) > 0)) return;
    if (await addTx(d.sum.account_id, { type, amount: Number(amount), date, description: desc || null, category_id: cid, ...(type === "expense" && commune ? { pour: null } : {}) })) { reload(); onClose(); }
  };
  return createPortal(
    <div className="fixed inset-0 z-50 backdrop-blur-sm bg-black/60 flex items-end md:items-center justify-center md:p-4" onClick={onClose}>
      <form onSubmit={submit} onClick={e => e.stopPropagation()} className={`${card} sheet w-full max-w-md rounded-b-none md:rounded-b-2xl space-y-4 max-h-[92vh] overflow-y-auto`}>
        <div className="flex justify-between items-center"><h3 className="font-semibold">Nouvelle opération</h3><button type="button" className="text-mute" onClick={onClose}><T>{"✕"}</T></button></div>
        <div className="grid grid-cols-2 gap-2">
          {([["expense", "− Dépense"], ["income", "+ Revenu"]] as const).map(([k, l]) => (
            <button type="button" key={k} onClick={() => { setType(k); setCat(""); }} className={`rounded-xl py-3 font-semibold ${type === k ? (k === "expense" ? "bg-neg text-night" : "bg-pos text-night") : "pill"}`}><T>{l}</T></button>))}
        </div>
        <div className="relative">
          <input autoFocus inputMode="decimal" className={`${inp} text-3xl font-bold text-center py-4`} type="number" min="1" step="any" placeholder="0" value={amount} onChange={e => setAmount(e.target.value)} required />
          <span className="absolute right-4 top-1/2 -translate-y-1/2 text-mute">Ar</span>
        </div>
        <div className="flex gap-2 overflow-x-auto">{[1000, 5000, 10000, 50000].map(n => <button type="button" key={n} className="pill rounded-full px-3 py-1.5 text-sm whitespace-nowrap" onClick={() => setAmount(String((Number(amount) || 0) + n))}>+{new Intl.NumberFormat("fr-FR").format(n).replace(/[\u202f\u00a0]/g, " ")}</button>)}</div>
        {type === "expense" && <CaseCommune value={commune} onChange={setCommune} />}
        <div className="flex flex-wrap gap-2 max-h-32 overflow-y-auto">
          <T>{list.map(c => <button type="button" key={c.id} onClick={() => setCat(c.id)} className={`rounded-full px-3 py-1.5 text-sm ${cid === c.id ? "pill-on" : "pill"}`}><T>{c.icon ? `${c.icon} ` : ""}</T>{c.name}</button>)}</T>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <input className={inp} type="date" value={date} onChange={e => setDate(e.target.value)} required />
          <input className={inp} placeholder="Description" value={desc} onChange={e => setDesc(e.target.value)} />
        </div>
        <button className={`${btn} w-full py-3`}>Enregistrer</button>
      </form>
    </div>
  , document.body);
}

type FullCat = { id: string; name: string; kind: string; color: string; icon: string | null; is_active: boolean };
const SWATCH = ["#B67A42", "#F0D5AF", "#647789", "#E5736F", "#34D399", "#60A5FA", "#A78BFA", "#F472B6", "#FBBF24", "#FB923C"];
const ICONS = ["🏠", "🍚", "🚌", "💊", "📱", "💡", "🎬", "🛍️", "🎓", "🧾", "🎁", "💼", "🏦", "🛒", "⚡", "🎯", "✈️", "🐟", "🧴", "📦"];

function Picker({ icon, color, setIcon, setColor }: { icon: string; color: string; setIcon: (v: string) => void; setColor: (v: string) => void }) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {SWATCH.map(c => <button type="button" key={c} onClick={() => setColor(c)} aria-label={c} className="w-7 h-7 rounded-full"
          style={{ background: c, outline: color === c ? "2px solid #F6E9D2" : "none", outlineOffset: 2 }} />)}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {ICONS.map(i => <button type="button" key={i} onClick={() => setIcon(icon === i ? "" : i)} className={`w-9 h-9 rounded-xl text-lg ${icon === i ? "pill-on" : "pill"}`}><T>{i}</T></button>)}
      </div>
    </div>
  );
}

function CatModal({ c, onClose, onDone }: { c: FullCat; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(c.name); const [icon, setIcon] = useState(c.icon ?? ""); const [color, setColor] = useState(c.color || SWATCH[0]);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const nm = name.trim(); if (!nm) return;
    const { error } = await supabase.from("categories").update({ name: nm, icon: icon || null, color }).eq("id", c.id);
    if (error) alert(error.code === "23505" ? "Une catégorie porte déjà ce nom." : error.message); else { pushToast("✓ Catégorie modifiée"); onDone(); onClose(); }
  };
  return createPortal(
    <div className="fixed inset-0 z-50 backdrop-blur-sm bg-black/60 flex items-end md:items-center justify-center md:p-4" onClick={onClose}>
      <form onSubmit={save} onClick={e => e.stopPropagation()} className={`${card} sheet w-full max-w-md rounded-b-none md:rounded-b-2xl space-y-4 max-h-[92vh] overflow-y-auto`}>
        <div className="flex justify-between items-center"><h3 className="font-semibold">Modifier la catégorie</h3><button type="button" className="text-mute" onClick={onClose}><T>{"✕"}</T></button></div>
        <label className={sub}>Nom<input className={inp} value={name} onChange={e => setName(e.target.value)} disabled={c.name === "Salaire"} required />
          {c.name === "Salaire" && <span className="text-xs">« Salaire » ne peut pas être renommée : les dépôts automatiques des projets en dépendent.</span>}</label>
        <Picker icon={icon} color={color} setIcon={setIcon} setColor={setColor} />
        <div className="flex gap-2">
          <button type="button" className={`${btn2} flex-1`} onClick={onClose}>Annuler</button>
          <button className={`${btn} flex-1`}>Enregistrer</button>
        </div>
      </form>
    </div>
  , document.body);
}

function Categories({ d, reload }: P) {
  const [all, setAll] = useState<FullCat[]>([]); const [err, setErr] = useState(false);
  const [flt, setFlt] = useState("expense");
  const [name, setName] = useState(""); const [kind, setKind] = useState("expense"); const [icon, setIcon] = useState(""); const [color, setColor] = useState(SWATCH[0]);
  const [ed, setEd] = useState<FullCat | null>(null);
  const fetchCats = async () => {
    const { data, error } = await supabase.from("categories").select("id,name,kind,color,icon,is_active").order("name");
    setErr(!!error); if (data) setAll(data as FullCat[]);
  };
  useEffect(() => { fetchCats(); }, []);
  const refresh = () => { fetchCats(); reload(); };
  const subIds = new Set(d.subs.map(x => x.category_id));
  const mine = all.filter(c => !subIds.has(c.id) && c.name !== "Abonnements");
  const count = (id: string) => d.txs.filter(t => t.category_id === id).length;
  const list = mine.filter(c => flt === "off" ? !c.is_active : c.is_active && c.kind === flt);
  const n = (f: (c: FullCat) => boolean) => mine.filter(f).length;

  const create = async (e: FormEvent) => {
    e.preventDefault();
    const nm = name.trim(); if (!nm) return;
    const { error } = await supabase.from("categories").insert({ name: nm, kind, color, icon: icon || null });
    if (error) alert(error.code === "23505" ? "Cette catégorie existe déjà (regardez aussi dans « Désactivées »)." : error.message);
    else { setName(""); setIcon(""); setFlt(kind); pushToast("✓ Catégorie ajoutée"); refresh(); }
  };
  const toggle = async (c: FullCat) => {
    if (c.is_active && c.name === "Salaire" && !confirm("« Salaire » sert aux dépôts automatiques des projets. La désactiver les arrêterait. Continuer ?")) return;
    const { error } = await supabase.from("categories").update({ is_active: !c.is_active }).eq("id", c.id);
    if (error) alert(error.message); else refresh();
  };
  const del = async (c: FullCat) => {
    if (c.name === "Salaire") { alert("« Salaire » est utilisée par les dépôts automatiques des projets : désactivez-la plutôt."); return; }
    const hasBudget = d.budgets.some(b => b.category_id === c.id);
    if (!confirm(`Supprimer la catégorie « ${c.name} » ?${hasBudget ? " Son budget sera supprimé aussi." : ""}`)) return;
    const { error } = await supabase.from("categories").delete().eq("id", c.id);
    if (error) alert(error.code === "23503" ? "Impossible : cette catégorie est déjà utilisée (transactions, abonnements ou prévisions). Désactivez-la plutôt." : error.message);
    else { pushToast("✓ Catégorie supprimée"); refresh(); }
  };

  return (
    <>
      <h2 className="text-2xl font-bold">Catégories</h2>
      <p className={sub}>Créez et personnalisez vos catégories (nom, icône, couleur). Une catégorie déjà utilisée ne peut pas être supprimée : désactivez-la, elle disparaît des listes mais garde son historique. Les catégories d’abonnements se gèrent dans l’onglet Abonnements.</p>
      <form onSubmit={create} className={`${card} space-y-3`}>
        <h3 className="font-semibold">Nouvelle catégorie</h3>
        <div className="grid grid-cols-2 gap-2">
          <select className={inp} value={kind} onChange={e => setKind(e.target.value)}><option value="expense">Dépense</option><option value="income">Revenu</option></select>
          <input className={inp} placeholder="Nom (ex. Cadeaux)" value={name} onChange={e => setName(e.target.value)} required />
        </div>
        <Picker icon={icon} color={color} setIcon={setIcon} setColor={setColor} />
        <button className={`${btn} w-full`}><T>{icon || "🏷️"}</T> Ajouter la catégorie</button>
      </form>
      <Tabs items={[["expense", `Dépenses (${n(c => c.is_active && c.kind === "expense")})`], ["income", `Revenus (${n(c => c.is_active && c.kind === "income")})`], ["off", `Désactivées (${n(c => !c.is_active)})`]]} value={flt} onChange={setFlt} />
      <div className={card}>
        {err && <p className="text-neg text-sm mb-2">Connexion requise pour gérer les catégories.</p>}
        <T>{list.map(c => (
          <div key={c.id} className="flex items-center gap-3 py-2 px-2 -mx-2 rounded-xl border-t border-line first:border-0 hover:bg-white/5 transition-colors">
            <span className="w-9 h-9 rounded-full grid place-items-center text-lg shrink-0" style={{ background: `${c.color}33`, boxShadow: `inset 0 0 0 2px ${c.color}` }}><T>{c.icon || "🏷️"}</T></span>
            <div className="min-w-0 flex-1"><div className="truncate">{c.name}</div><div className={sub}>{count(c.id)} opération(s){flt === "off" ? ` · ${c.kind === "income" ? "revenu" : "dépense"}` : ""}</div></div>
            <button className="text-mute px-1" title="Modifier" onClick={() => setEd(c)}><T>{"✏️"}</T></button>
            <button className="text-mute px-1" title={c.is_active ? "Désactiver" : "Réactiver"} onClick={() => toggle(c)}><T>{c.is_active ? "⏸" : "▶"}</T></button>
            <button className="text-mute px-1" title="Supprimer" onClick={() => del(c)}><T>{"🗑"}</T></button>
          </div>))}</T>
        {!list.length && <p className={sub}>{flt === "off" ? "Aucune catégorie désactivée." : "Aucune catégorie."}</p>}
      </div>
      {ed && <CatModal c={ed} onClose={() => setEd(null)} onDone={refresh} />}
    </>
  );
}

const normName = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

function WeekLines({ d }: { d: Data }) {
  const [off, setOff] = useState(0);
  const now = new Date(); const base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const mon = addDays(base, -((base.getDay() + 6) % 7) - 7 * off);
  const todayStr = ymd(base);
  const series = [{ key: "ali", name: "Alimentation", color: "#D69A5B" }, { key: "tra", name: "Transport", color: "#F0D5AF" }, { key: "cre", name: "Mobile et Internet", color: "#8FB8E0" }];
  const names = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];
  const data = Array.from({ length: 7 }, (_, i) => {
    const dt = addDays(mon, i), ds = ymd(dt);
    const row: Record<string, string | number | null> = { x: `${names[i]} ${dt.getDate()}` };
    series.forEach(sr => {
      row[sr.key] = ds > todayStr ? null : d.txs.filter(t => isExp(t) && t.date === ds && t.categories && normName(t.categories.name) === normName(sr.name)).reduce((a, t) => a + Number(t.amount), 0);
    });
    return row;
  });
  const tot = (k: string) => data.reduce((a, r) => a + Number(r[k] ?? 0), 0);
  const fmt = (x: Date, y?: boolean) => x.toLocaleDateString("fr-FR", { day: "numeric", month: "short", ...(y ? { year: "numeric" } : {}) });
  const sun = addDays(mon, 6);
  return (
    <div className={card}>
      <div className="flex items-center justify-between gap-2 mb-3">
        <button className={btn2} onClick={() => setOff(off + 1)} aria-label="Semaine précédente"><T>{"◀"}</T></button>
        <div className="text-center">
          <b>Du {fmt(mon)} au {fmt(sun, true)}</b>
          <div className="text-xs text-mute">{off === 0 ? "Semaine en cours" : off === 1 ? "Semaine précédente" : `Il y a ${off} semaines`}</div>
        </div>
        <button className={btn2} disabled={off === 0} onClick={() => setOff(off - 1)} aria-label="Semaine suivante"><T>{"▶"}</T></button>
      </div>
      <h3 className="font-semibold mb-1">Dépenses par jour</h3>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-mute mb-2">
        {series.map(sr => <span key={sr.key}><span style={{ color: sr.color }}>●</span> {sr.name} <b className="text-fg">{ar(tot(sr.key))}</b></span>)}
      </div>
      <div className="h-60"><ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 5, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={COL.grid} strokeDasharray="3 3" />
          <XAxis dataKey="x" stroke={COL.mute} tick={{ fontSize: 11 }} interval={0} />
          <YAxis stroke={COL.mute} tick={{ fontSize: 11 }} width={40} tickFormatter={ytick} />
          <Tooltip {...tip} />
          {series.map(sr => <Line key={sr.key} type="monotone" dataKey={sr.key} name={sr.name} stroke={sr.color} strokeWidth={3} dot={{ r: 3 }} />)}
        </LineChart></ResponsiveContainer></div>
      {off > 0 && <button className="text-xs text-soft mt-2" onClick={() => setOff(0)}>↺ Revenir à la semaine en cours</button>}
    </div>
  );
}
