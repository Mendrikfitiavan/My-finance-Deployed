import { useCallback, useEffect, useState } from 'react'
import { NavLink, Route, Routes } from 'react-router-dom'
import type { Session } from '@supabase/supabase-js'
import { supabase } from './lib/supabase'
import { charger, type Donnees } from './services'
import Auth from './pages/Auth'
import { Accueil, Categories, Transactions } from './pages/Ecrans'

export default function App() {
  const [session, setSession] = useState<Session | null>(), [recup, setRecup] = useState(false)
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((ev, s) => { setSession(s); if (ev === 'PASSWORD_RECOVERY') setRecup(true) })
    return () => data.subscription.unsubscribe()
  }, [])
  if (session === undefined) return <p className="p-4">Chargement…</p>
  if (recup) return <Auth initial="nouveau" fini={() => setRecup(false)} />
  if (!session) return <Auth />
  // key : aucune donnée d'un compte ne reste affichée pour un autre
  return <Espace key={session.user.id} email={session.user.email ?? ''} />
}

function Espace({ email }: { email: string }) {
  const [d, setD] = useState<Donnees>(), [erreur, setErreur] = useState(''), [info, setInfo] = useState(''), [occupe, setOccupe] = useState(false)
  const recharger = useCallback(async () => { try { setD(await charger()) } catch { setErreur('Chargement impossible.') } }, [])
  useEffect(() => { void recharger() }, [recharger])
  async function agir(f: () => Promise<void>) {
    setOccupe(true); setErreur(''); setInfo('')
    try { await f(); await recharger(); setInfo('Enregistré.'); return true }
    catch (e) { setErreur((e as Error).message); return false }
    finally { setOccupe(false) }
  }
  const liens = [['/', 'Accueil'], ['/transactions', 'Transactions'], ['/categories', 'Catégories']]
  const p = d && { ...d, agir, occupe }
  return <div className="lg:pl-60">
    <nav className="fixed z-10 bg-carte bottom-0 inset-x-0 flex justify-around p-2 lg:top-0 lg:right-auto lg:w-60 lg:flex-col lg:justify-start lg:gap-2">
      {liens.map(([to, nom]) => <NavLink key={to} to={to} end className={({ isActive }) => `p-3 rounded-[10px] ${isActive ? 'bg-champ text-orange' : ''}`}>{nom}</NavLink>)}
      <button className="p-3 lg:mt-auto text-left" title={email} onClick={() => supabase.auth.signOut()}>Se déconnecter</button>
    </nav>
    <main className="max-w-3xl mx-auto p-4 pb-24 space-y-3">
      <p role="status" className="text-succes">{info}</p>
      {erreur && <p role="alert" className="text-erreur">{erreur} <button className="btn2" onClick={() => { setErreur(''); void recharger() }}>Réessayer</button></p>}
      {!p ? <p>Chargement…</p> : <Routes>
        <Route path="/transactions" element={<Transactions {...p} />} />
        <Route path="/categories" element={<Categories {...p} />} />
        <Route path="*" element={<Accueil {...p} />} />
      </Routes>}
    </main>
  </div>
}
