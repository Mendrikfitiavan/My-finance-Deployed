import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { ar, aujourdhui, dateFr } from '../lib/format'
import { enregistrer, supprimerCategorie, supprimerTransaction, type Donnees, type Transaction, type Type } from '../services'
export type Props = Donnees & { agir: (f: () => Promise<void>) => Promise<boolean>; occupe: boolean }

function Ligne({ t, d }: { t: Transaction; d: Donnees }) {
  return <div><div>{d.categories.find(c => c.id === t.categorie_id)?.nom}</div><div className="text-sm text-doux">{dateFr(t.date)} {t.note}</div></div>
}
const Montant = ({ t }: { t: Transaction }) => <b className={t.type === 'revenu' ? 'text-succes' : 'text-erreur'}>{t.type === 'revenu' ? '+ ' : '− '}{ar(t.montant)}</b>

export function Accueil(d: Props) {
  const mois = aujourdhui().slice(0, 7)
  const total = (type: Type) => d.transactions.filter(t => t.type === type && t.date.startsWith(mois)).reduce((s, t) => s + t.montant, 0)
  return <>
    <div className="carte"><p className="text-doux">Solde disponible</p><p className="text-3xl font-bold tabular-nums">{ar(d.solde)}</p></div>
    <div className="grid sm:grid-cols-2 gap-3">
      <div className="carte">Revenus du mois<p className="text-xl text-succes">+ {ar(total('revenu'))}</p></div>
      <div className="carte">Dépenses du mois<p className="text-xl text-erreur">− {ar(total('depense'))}</p></div>
    </div>
    <div className="carte"><h2 className="font-semibold">Dernières transactions</h2>
      {d.transactions.slice(0, 5).map(t => <div key={t.id} className="flex justify-between gap-2"><Ligne t={t} d={d} /><Montant t={t} /></div>)}
      <Link className="btn inline-flex items-center" to="/transactions">Ajouter une transaction</Link></div>
  </>
}

const vide = () => ({ id: '', type: 'depense' as Type, montant: '', categorie_id: '', date: aujourdhui(), note: '' })
export function Transactions(d: Props) {
  const [f, setF] = useState(vide), [mois, setMois] = useState(aujourdhui().slice(0, 7))
  const [type, setType] = useState(''), [cat, setCat] = useState(''), [q, setQ] = useState('')
  const liste = d.transactions.filter(t => t.date.startsWith(mois) && (!type || t.type === type) && (!cat || t.categorie_id === cat)
    && `${t.note ?? ''} ${d.categories.find(c => c.id === t.categorie_id)?.nom}`.toLowerCase().includes(q.toLowerCase()))
  async function valider(e: FormEvent) {
    e.preventDefault()
    const { id, ...v } = f
    if (await d.agir(() => enregistrer('transactions', { ...v, montant: Number(v.montant) }, id || undefined))) setF(vide())
  }
  return <>
    {d.categories.length === 0 ? <div className="carte">Aucune catégorie. <Link className="underline" to="/categories">Créer la première</Link></div> :
      <form onSubmit={valider} className="carte">
        <select aria-label="Type" className="champ" value={f.type} onChange={e => setF({ ...f, type: e.target.value as Type, categorie_id: '' })}><option value="depense">Dépense</option><option value="revenu">Revenu</option></select>
        <label className="block">Montant (Ar)<input className="champ" type="number" inputMode="numeric" min="1" step="1" required value={f.montant} onChange={e => setF({ ...f, montant: e.target.value })} /></label>
        <label className="block">Catégorie<select className="champ" required value={f.categorie_id} onChange={e => setF({ ...f, categorie_id: e.target.value })}><option value="">Choisir</option>{d.categories.filter(c => c.type === f.type).map(c => <option key={c.id} value={c.id}>{c.nom}</option>)}</select></label>
        <label className="block">Date<input className="champ" type="date" required value={f.date} onChange={e => setF({ ...f, date: e.target.value })} /></label>
        <label className="block">Note (facultative)<input className="champ" value={f.note} onChange={e => setF({ ...f, note: e.target.value })} /></label>
        <button className="btn w-full" disabled={d.occupe}>{f.id ? 'Modifier' : 'Ajouter'}</button>
        {f.id && <button type="button" className="btn2 w-full" onClick={() => setF(vide())}>Annuler</button>}
      </form>}
    <div className="grid sm:grid-cols-2 gap-2">
      <input aria-label="Mois" type="month" className="champ" value={mois} onChange={e => setMois(e.target.value)} />
      <input aria-label="Rechercher" placeholder="Rechercher" className="champ" value={q} onChange={e => setQ(e.target.value)} />
      <select aria-label="Filtrer par type" className="champ" value={type} onChange={e => setType(e.target.value)}><option value="">Tous les types</option><option value="depense">Dépenses</option><option value="revenu">Revenus</option></select>
      <select aria-label="Filtrer par catégorie" className="champ" value={cat} onChange={e => setCat(e.target.value)}><option value="">Toutes les catégories</option>{d.categories.map(c => <option key={c.id} value={c.id}>{c.nom}</option>)}</select>
    </div>
    <div className="carte">{liste.length === 0 && <p>Aucune transaction.</p>}{liste.map(t => <div key={t.id} className="flex flex-wrap justify-between items-center gap-2"><Ligne t={t} d={d} /><Montant t={t} /><span className="flex gap-2">
      <button className="btn2" onClick={() => { setF({ ...t, montant: String(t.montant), note: t.note ?? '' }); scrollTo(0, 0) }}>Modifier</button>
      <button className="btn2 text-erreur" disabled={d.occupe} onClick={() => confirm('Supprimer cette transaction ?') && d.agir(() => supprimerTransaction(t.id))}>Supprimer</button></span></div>)}</div>
  </>
}

export function Categories(d: Props) {
  const [type, setType] = useState<Type>('depense'), [nom, setNom] = useState(''), [couleur, setCouleur] = useState('#F97316')
  const [remp, setRemp] = useState<Record<string, string>>({})
  const liste = d.categories.filter(c => c.type === type)
  async function ajouter(e: FormEvent) { e.preventDefault(); if (await d.agir(() => enregistrer('categories', { nom: nom.trim(), type, couleur }))) setNom('') }
  return <>
    <div className="grid grid-cols-2 gap-2">{(['depense', 'revenu'] as const).map(t => <button key={t} className={t === type ? 'btn' : 'btn2'} onClick={() => setType(t)}>{t === 'depense' ? 'Dépenses' : 'Revenus'}</button>)}</div>
    <form onSubmit={ajouter} className="carte"><label className="block">Nom<input className="champ" required maxLength={40} value={nom} onChange={e => setNom(e.target.value)} /></label>
      <label className="flex items-center gap-2">Couleur<input type="color" value={couleur} onChange={e => setCouleur(e.target.value)} /></label><button className="btn" disabled={d.occupe}>Créer la catégorie</button></form>
    <div className="carte">{liste.length === 0 && <p>Aucune catégorie.</p>}{liste.map(c => <div key={c.id} className="flex flex-wrap items-center gap-2">
      <input type="color" aria-label={`Couleur de ${c.nom}`} value={c.couleur} onChange={e => d.agir(() => enregistrer('categories', { couleur: e.target.value }, c.id))} /><span className="grow">{c.nom}</span>
      <button className="btn2" onClick={() => { const n = prompt('Nouveau nom', c.nom)?.trim(); if (n) d.agir(() => enregistrer('categories', { nom: n }, c.id)) }}>Renommer</button>
      {d.transactions.some(t => t.categorie_id === c.id) && <select aria-label="Reclasser vers" className="champ !w-auto" value={remp[c.id] ?? ''} onChange={e => setRemp({ ...remp, [c.id]: e.target.value })}><option value="">Reclasser vers…</option>{liste.filter(x => x.id !== c.id).map(x => <option key={x.id} value={x.id}>{x.nom}</option>)}</select>}
      <button className="btn2 text-erreur" disabled={d.occupe} onClick={() => confirm(`Supprimer « ${c.nom} » ?`) && d.agir(() => supprimerCategorie(c.id, remp[c.id] || null))}>Supprimer</button></div>)}</div>
  </>
}
