import { ImageResponse } from "next/og";

// Social share card, generated at request/build time — no binary asset.
export const alt = "Zero-Trust Trader — markets, decisions and evidence";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
// Generate on demand: static generation timed out in local builds (font fetch).
export const dynamic = "force-dynamic";

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          padding: "72px",
          background: "#14141f",
          color: "#f4f4f8",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "24px" }}>
          <div
            style={{
              width: "88px",
              height: "88px",
              borderRadius: "20px",
              border: "4px solid #2dd4a8",
              background: "#0e141e",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: "44px",
              color: "#2dd4a8",
            }}
          >
            Z
          </div>
          <div style={{ fontSize: "64px", fontWeight: 700 }}>Zero-Trust Trader</div>
        </div>
        <div style={{ marginTop: "36px", fontSize: "34px", lineHeight: 1.35, color: "#c9c9d6" }}>
          Decision-first dashboard: market scan, ranked strategies, DeepSeek + Jev
          AI decisions, news with sources — evidence shown for every claim.
        </div>
        <div style={{ marginTop: "44px", display: "flex", gap: "16px" }}>
          <div
            style={{
              padding: "10px 22px",
              borderRadius: "999px",
              background: "rgba(245,158,11,0.18)",
              color: "#fbbf24",
              fontSize: "26px",
              fontWeight: 700,
            }}
          >
            Real read-only · paper trading
          </div>
          <div
            style={{
              padding: "10px 22px",
              borderRadius: "999px",
              background: "rgba(45,212,168,0.15)",
              color: "#2dd4a8",
              fontSize: "26px",
              fontWeight: 700,
            }}
          >
            Live trading OFF
          </div>
        </div>
        <div style={{ marginTop: "36px", fontSize: "24px", color: "#8b8b9e" }}>
          Not financial advice. You can lose money.
        </div>
      </div>
    ),
    size,
  );
}
