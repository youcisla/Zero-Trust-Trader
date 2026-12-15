import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import "./globals.css";
import { Providers } from "./providers";
import { pageMetadata } from "@/lib/page-metadata";

const plexSans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-plex-sans",
});
const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-plex-mono",
});

export const metadata: Metadata = {
  metadataBase: new URL("https://youcisla-trade-bot.vercel.app"),
  ...pageMetadata({
    title: "Zero-Trust Trader — markets, decisions and evidence",
    description:
      "Markets, AI decisions with the evidence shown, and your eToro Real portfolio read-only by default (Demo optional). Paper trading — no real orders are placed. Not financial advice. You can lose money.",
    path: "/",
  }),
  keywords: ["trading", "eToro", "Real account read-only", "Demo optional", "paper trading", "DeepSeek", "Jev", "dashboard"],
  authors: [{ name: "Zero-Trust Trader" }],
  icons: { icon: "/logo.svg" },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#1a1815" },
    { media: "(prefers-color-scheme: light)", color: "#f6f4f1" },
  ],
  width: "device-width",
  initialScale: 1,
  // Lets env(safe-area-inset-*) report the notch/home-indicator area so
  // the fixed mobile nav can pad clear of it. Zoom stays enabled.
  viewportFit: "cover",
};

// Runs before first paint: saved theme wins, else the OS preference.
// Prevents a dark flash for light-theme users (and vice versa).
const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem("ztt-theme");var dark=t?t==="dark":window.matchMedia("(prefers-color-scheme: dark)").matches;document.documentElement.classList.toggle("dark",dark);document.documentElement.style.colorScheme=dark?"dark":"light";}catch(e){document.documentElement.classList.add("dark");}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className={`${plexSans.variable} ${plexMono.variable} antialiased`}>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
