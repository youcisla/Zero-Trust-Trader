import type { Metadata } from "next";
export const metadata: Metadata = { title: "Mentions légales — Zero-Trust Trader" };
// Placeholder pending legal review (REG-08): publisher identity fields
// must be completed by the owner; nothing is invented here.
export default function MentionsLegalesPage() {
  return (
    <article className="mx-auto max-w-3xl space-y-4 text-sm leading-6">
      <h1 className="text-2xl font-semibold tracking-tight">Mentions légales</h1>
      <p className="rounded-lg border border-warn/40 p-3">
        Draft for legal review — publisher identity, contact and hosting details must be
        completed by the owner before wider use. No identity is invented on this page.
      </p>
      <p>
        Zero-Trust Trader — outil de recherche et de paper trading. Pas un conseil financier.
        Aucun ordre réel n&apos;est placé ; le trading réel est désactivé. Vous pouvez perdre de
        l&apos;argent.
      </p>
      <p>Hébergement : Vercel. Éditeur : à compléter par le propriétaire (revue juridique requise).</p>
    </article>
  );
}
