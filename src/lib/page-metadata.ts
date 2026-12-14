import type { Metadata } from "next";

/**
 * One metadata shape for every page (ibelick fixing-metadata): the page
 * title and description are stated once and mirrored into Open Graph and
 * Twitter, so a shared link never describes the page differently from the
 * page itself. The canonical is the page's own path (resolved against
 * metadataBase in the root layout), which also strips query strings such
 * as /login?returnTo=… from the indexed URL.
 *
 * No JSON-LD: nothing here is a product, article or organisation record
 * that structured data could describe without inventing facts.
 */
export function pageMetadata({
  title,
  description,
  path,
}: {
  title: string;
  description: string;
  /** Canonical path for this page, e.g. "/markets". */
  path: string;
}): Metadata {
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: {
      title,
      description,
      url: path,
      siteName: "Zero-Trust Trader",
      type: "website",
      // Stated explicitly: a page-level openGraph object replaces the
      // inherited one, which would otherwise drop the share image.
      // This is the existing generated card (src/app/opengraph-image.tsx).
      images: [
        {
          url: "/opengraph-image",
          width: 1200,
          height: 630,
          alt: "Zero-Trust Trader — markets, decisions and evidence",
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: ["/opengraph-image"],
    },
  };
}
