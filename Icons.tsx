import { Children, Fragment, type ReactNode } from "react";
import * as P from "@phosphor-icons/react";

const MAP: Record<string, P.Icon> = {
  "🏠": P.House, "💸": P.Repeat, "🎯": P.Target, "👛": P.StackPlus, "🗂": P.Database, "👤": P.UserCircle, "⏻": P.Power,
  "📴": P.WifiSlash, "🔄": P.ArrowsClockwise, "🔁": P.Repeat, "📊": P.ChartBar, "🤝": P.Handshake, "🔮": P.ChartLineUp,
  "🏷": P.Tag, "👋": P.HandWaving, "✏": P.PencilSimple, "✕": P.X, "💡": P.Lightbulb, "🎉": P.Confetti, "🗑": P.Trash,
  "✅": P.CheckCircle, "⚠": P.Warning, "✋": P.Hand, "➕": P.Plus, "📈": P.TrendUp, "⬇": P.DownloadSimple, "⏸": P.Pause,
  "▶": P.Play, "✓": P.Check, "🍚": P.BowlFood, "🚌": P.Bus, "💊": P.Pill, "📱": P.DeviceMobile, "🎬": P.FilmSlate,
  "🛍": P.Handbag, "🎓": P.GraduationCap, "🧾": P.Receipt, "🎁": P.Gift, "💼": P.Briefcase, "🏦": P.Bank,
  "🛒": P.ShoppingCart, "⚡": P.Lightning, "✈": P.Airplane, "🐟": P.Fish, "🧴": P.Drop, "📦": P.Package,
  "💳": P.CreditCard, "💵": P.Money, "🪙": P.Coins,
};
const COULEURS: Record<string, string> = { "🟠": "#F97316", "🟡": "#FACC15", "🔵": "#3B82F6", "🟢": "#22C55E", "🔴": "#EF4444", "🟣": "#A855F7" };
const RE = new RegExp(`(${[...Object.keys(MAP), ...Object.keys(COULEURS)].join("|")})\\uFE0F?`, "u");

function convertir(s: string): ReactNode {
  return s.split(RE).map((p, i) => {
    if (i % 2 === 0) return p;
    const C = MAP[p] ?? P.Circle;
    return <C key={i} weight="fill" size="1.25em" color={COULEURS[p]} aria-hidden className="inline-block align-[-0.22em]" />;
  });
}
/** Remplace les emojis d'un texte par les icônes de l'application (les données enregistrées ne changent pas). */
export function T({ children }: { children?: ReactNode }) {
  return <>{Children.map(children, c => typeof c === "string" ? <Fragment>{convertir(c)}</Fragment> : c)}</>;
}
