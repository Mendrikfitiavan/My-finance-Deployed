import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
type Mode = 'connexion' | 'inscription' | 'oubli' | 'nouveau'
const titres = { connexion: 'Se connecter', inscription: 'Créer un compte', oubli: 'Mot de passe oublié', nouveau: 'Nouveau mot de passe' }
export default function Auth({ initial = 'connexion', fini }: { initial?: Mode; fini?: () => void }) {
  const [mode, setMode] = useState<Mode>(initial), [email, setEmail] = useState(''), [mdp, setMdp] = useState('')
  const [msg, setMsg] = useState(''), [occupe, setOccupe] = useState(false)
  async function valider(e: FormEvent) {
    e.preventDefault(); setOccupe(true); setMsg('')
    const url = location.origin + location.pathname
    const { error } = mode === 'connexion' ? await supabase.auth.signInWithPassword({ email, password: mdp })
      : mode === 'inscription' ? await supabase.auth.signUp({ email, password: mdp, options: { emailRedirectTo: url } })
      : mode === 'oubli' ? await supabase.auth.resetPasswordForEmail(email, { redirectTo: url })
      : await supabase.auth.updateUser({ password: mdp })
    setOccupe(false)
    if (error) setMsg(mode === 'connexion' ? 'Connexion impossible. Vérifiez l’e-mail, le mot de passe et la confirmation du compte.' : 'Action impossible. Vérifiez les champs puis réessayez.')
    else if (mode === 'inscription' || mode === 'oubli') setMsg('Consultez votre boîte e-mail pour continuer.')
    else fini?.()
  }
  return <main className="min-h-screen grid place-items-center p-4">
    <form onSubmit={valider} className="carte w-full max-w-sm">
      <h1 className="text-2xl font-bold">MY FINANCE</h1><h2>{titres[mode]}</h2>
      {mode !== 'nouveau' && <label className="block">Adresse e-mail<input className="champ" type="email" required value={email} onChange={e => setEmail(e.target.value)} /></label>}
      {mode !== 'oubli' && <label className="block">Mot de passe<input className="champ" type="password" required minLength={8} value={mdp} onChange={e => setMdp(e.target.value)} /></label>}
      <p role="status" className="text-alerte">{msg}</p>
      <button className="btn w-full" disabled={occupe}>{titres[mode]}</button>
      {mode === 'connexion' && <><button type="button" className="btn2 w-full" onClick={() => setMode('inscription')}>Créer un compte</button><button type="button" className="underline py-2" onClick={() => setMode('oubli')}>Mot de passe oublié ?</button></>}
      {(mode === 'inscription' || mode === 'oubli') && <button type="button" className="underline py-2" onClick={() => setMode('connexion')}>Retour à la connexion</button>}
    </form>
  </main>
}
