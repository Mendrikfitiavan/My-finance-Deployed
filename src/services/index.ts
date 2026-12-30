import { supabase } from '../lib/supabase'
export type Type = 'depense' | 'revenu'
export type Categorie = { id: string; nom: string; type: Type; couleur: string }
export type Transaction = { id: string; type: Type; montant: number; categorie_id: string; date: string; note: string | null }
export function verifier(error: { message: string; code?: string } | null) {
  if (!error) return
  throw new Error(error.code === '23505' ? 'Ce nom existe déjà.' : error.code === '23503' ? 'Élément encore utilisé : choisissez une catégorie de remplacement.' : error.message)
}
export async function charger() {
  const c = await supabase.from('categories').select('*').order('nom'); verifier(c.error)
  const transactions: Transaction[] = []
  for (let i = 0; ; i += 1000) {
    const r = await supabase.from('transactions').select('*').order('date', { ascending: false }).order('id').range(i, i + 999); verifier(r.error)
    transactions.push(...(r.data as Transaction[])); if (r.data!.length < 1000) break
  }
  const s = await supabase.rpc('solde_disponible'); verifier(s.error)
  return { categories: c.data as Categorie[], transactions, solde: Number(s.data) }
}
export type Donnees = Awaited<ReturnType<typeof charger>>
export const enregistrer = async (table: 'categories' | 'transactions', valeurs: Record<string, unknown>, id?: string) =>
  verifier((id ? await supabase.from(table).update(valeurs).eq('id', id) : await supabase.from(table).insert(valeurs)).error)
export const supprimerTransaction = async (id: string) => verifier((await supabase.from('transactions').delete().eq('id', id)).error)
export const supprimerCategorie = async (id: string, remplacement: string | null) =>
  verifier((await supabase.rpc('supprimer_categorie', { p_id: id, p_remplacement: remplacement })).error)
