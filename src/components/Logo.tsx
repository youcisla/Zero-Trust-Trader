// Zero-Trust Trader logo — inline SVG (no binary assets).
// A shield (zero-trust: verify everything) with an upward chart line.
export function Logo({ className = "size-9" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} role="img" aria-label="Zero-Trust Trader logo">
      <rect x="2" y="2" width="60" height="60" rx="14" fill="#0e141e" />
      <rect x="2" y="2" width="60" height="60" rx="14" fill="none" stroke="#2dd4a8" strokeWidth="2.5" />
      <polyline
        points="14,44 26,34 34,38 46,22 52,16"
        fill="none"
        stroke="#2dd4a8"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="52" cy="16" r="3.5" fill="#2dd4a8" />
      <text x="32" y="56" textAnchor="middle" fontSize="11" fontWeight="700" fill="#ffffff" fontFamily="Inter, sans-serif">
        ZTT
      </text>
    </svg>
  );
}
