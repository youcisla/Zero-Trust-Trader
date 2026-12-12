import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { Providers } from "./providers";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });

export const metadata: Metadata = {
  metadataBase: new URL("https://youcisla-trade-bot.vercel.app"),
  title: "Zero-Trust Trader — Demo / Paper Trading Dashboard",
  description:
    "A decision-first dashboard for markets, AI decisions and your eToro Demo portfolio — in plain language, with the evidence shown for every claim. Demo / paper only. Not financial advice. You can lose money.",
  keywords: ["trading", "eToro", "Demo", "paper trading", "DeepSeek", "Jev", "dashboard"],
  authors: [{ name: "Zero-Trust Trader" }],
  openGraph: {
    title: "Zero-Trust Trader — Demo / Paper Trading Dashboard",
    description:
      "Decision-first dashboard: market scan, ranked strategies, DeepSeek + Jev AI decisions, real-time news with sources. Demo / paper only.",
    url: "https://youcisla-trade-bot.vercel.app",
    siteName: "Zero-Trust Trader",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Zero-Trust Trader — Demo / Paper Trading Dashboard",
    description:
      "Market scan, ranked strategies, DeepSeek + Jev decisions, news with sources. Demo / paper only. Not financial advice.",
  },
  icons: { icon: "/logo.svg" },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#14141f" },
    { media: "(prefers-color-scheme: light)", color: "#f6f6f8" },
  ],
  width: "device-width",
  initialScale: 1,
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
      <body className={`${inter.variable} antialiased`}>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
