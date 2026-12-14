import type { Metadata } from "next";
import { pageMetadata } from "@/lib/page-metadata";
export const metadata: Metadata = pageMetadata({
  title: "Mentions légales — Zero-Trust Trader",
  description:
    "Mentions légales en brouillon, en attente de revue juridique. Zero-Trust Trader est un outil de recherche et de paper trading, pas un conseil financier. Aucun ordre réel n'est placé.",
  path: "/mentions-legales",
});
// Draft pending legal review (REG-08/09): publisher identity fields
// must be completed by the owner; nothing is invented here. Canonical
// labelling register: docs/ztt-2.0/legal-labelling.md (Sprint 7).
export default function MentionsLegalesPage() {
  return (
    <article lang="fr" className="mx-auto max-w-prose space-y-4 pb-4 text-sm leading-6">
      <h1 className="text-2xl font-semibold leading-tight tracking-tight text-balance sm:text-3xl">Mentions légales</h1>
      <p className="rounded-lg border border-warn/40 p-4 leading-6">
        Brouillon en attente de revue juridique — l&apos;identité de l&apos;éditeur, ses
        coordonnées et les coordonnées complètes de l&apos;hébergeur doivent être complétées par
        le propriétaire avant tout usage élargi. Aucune identité n&apos;est inventée sur cette
        page. Draft for legal review — no publisher identity is invented here.
      </p>
      <h2 className="pt-4 text-base font-semibold leading-6 tracking-tight">Éditeur du site</h2>
      <ul className="list-disc space-y-1.5 pl-5 marker:text-muted-foreground">
        <li>Nom / dénomination de l&apos;éditeur : à compléter par le propriétaire.</li>
        <li>Forme juridique et capital social (si applicable) : à compléter.</li>
        <li>Adresse du siège / de domiciliation : à compléter.</li>
        <li>Adresse e-mail et numéro de téléphone de contact : à compléter.</li>
        <li>Numéro d&apos;immatriculation (RCS / RNE / SIREN, si applicable) : à compléter.</li>
        <li>Directeur de la publication : à compléter.</li>
      </ul>
      <h2 className="pt-4 text-base font-semibold leading-6 tracking-tight">Hébergement</h2>
      <p>
        Hébergeur : Vercel. Dénomination complète, adresse et numéro de téléphone de
        l&apos;hébergeur : à compléter par le propriétaire et à vérifier en revue juridique.
      </p>
      <h2 className="pt-4 text-base font-semibold leading-6 tracking-tight">Nature du service</h2>
      <p>
        Zero-Trust Trader — outil de recherche et de paper trading. Pas un conseil financier.
        Aucun ordre réel n&apos;est placé ; le trading réel est désactivé. Le compte eToro réel
        est en lecture seule par défaut, le compte Demo est optionnel. Vous pouvez perdre de
        l&apos;argent ; aucun profit n&apos;est promis.
      </p>
      <p>
        Les votes DeepSeek et Jev sont des contenus générés par intelligence artificielle,
        signalés comme tels là où ils sont affichés. Ce sont des votes uniquement : des contrôles
        déterministes et un veto Risk décident, et aucun contenu d&apos;IA ne fait l&apos;objet
        d&apos;une revue humaine individuelle. Aucune conformité ni certification au titre du
        règlement européen sur l&apos;IA (AI Act) n&apos;est revendiquée sur cette page.
      </p>
      <p>
        Les lignes crypto sont un catalogue et des signaux en paper trading uniquement.
        Zero-Trust Trader n&apos;est pas un prestataire de services sur crypto-actifs : il
        n&apos;est pas agréé au titre de MiCA (aucun agrément PSCA) et n&apos;est ni approuvé ni
        supervisé par l&apos;AMF. Il ne propose ni conservation, ni échange, ni transfert, ni
        ordre, ni conseil sur crypto-actifs. Les crypto-actifs, en particulier les meme coins,
        sont extrêmement risqués et vous pouvez perdre tout l&apos;argent investi.
      </p>
    </article>
  );
}
