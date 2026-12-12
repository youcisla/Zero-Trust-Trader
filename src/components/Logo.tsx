// Zero-Trust Trader logo — inline SVG (no binary assets).
// A shield (zero-trust: verify everything) with an upward chart line.
export function Logo({ className = "size-9" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} role="img" aria-label="Zero-Trust Trader logo">
      <rect x="2" y="2" width="60" height="60" rx="14" fill="#0e141e" />
      <rect x="2" y="2" width="60" height="60" rx="14" fill="none" stroke="#2dd4a8" strokeWidth="2.5" />
      <polyline
        points="13,47 25,35 34,40 46,22 52,15"
        fill="none"
        stroke="#2dd4a8"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="52" cy="15" r="3.5" fill="#2dd4a8" />
    </svg>
  );
}
