// Zero-Trust Trader logo — inline SVG (no binary assets).
// A shield (zero-trust: verify everything) carrying a chart line.
// Flat colour only: no gradient, no glow. The dark tile and teal line
// read on both the light and dark themes, so the mark never needs a
// theme swap.
export function Logo({ className = "size-9", decorative = false }: { className?: string; decorative?: boolean }) {
  return (
    <svg viewBox="0 0 64 64" className={className} focusable="false" {...(decorative ? { "aria-hidden": true } : { role: "img" as const, "aria-label": "Zero-Trust Trader logo" })}>
      <rect x="2" y="2" width="60" height="60" rx="14" fill="#0e141e" />
      <rect x="2" y="2" width="60" height="60" rx="14" fill="none" stroke="#2dd4a8" strokeWidth="2" />
      {/* Shield outline, quieter than the chart line it protects. */}
      <path
        d="M32 10 L50 16 V31 C50 43 42.5 51 32 55 C21.5 51 14 43 14 31 V16 Z"
        fill="none"
        stroke="#2dd4a8"
        strokeOpacity="0.4"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <polyline
        points="20,42 28,33 34,37 44,24"
        fill="none"
        stroke="#2dd4a8"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* End point ringed in the tile colour so it stays legible at 36px. */}
      <circle cx="44" cy="24" r="4" fill="#2dd4a8" stroke="#0e141e" strokeWidth="1.5" />
    </svg>
  );
}
