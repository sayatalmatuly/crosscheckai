"use client";
// Декоративный «стеклянный» фасад вместо фотографии здания
export function BuildingArt({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 520 220" className={className} preserveAspectRatio="xMidYMid slice" aria-hidden>
      <defs>
        <linearGradient id="glass" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#93c5fd" stopOpacity=".35" />
          <stop offset="100%" stopColor="#1e3a8a" stopOpacity=".05" />
        </linearGradient>
        <linearGradient id="fade" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#000" stopOpacity="1" /><stop offset="35%" stopColor="#000" stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points="200,220 330,10 520,40 520,220" fill="url(#glass)" />
      <polygon points="330,10 520,40 520,58 330,30" fill="#e2e8f0" fillOpacity=".25" />
      {Array.from({ length: 12 }).map((_, i) => (
        <line key={`h${i}`} x1={330 - i * 11} y1={30 + i * 16} x2="520" y2={58 + i * 14} stroke="#cbd5e1" strokeOpacity=".22" />
      ))}
      {Array.from({ length: 9 }).map((_, i) => (
        <line key={`v${i}`} x1={340 + i * 22} y1={12 + i * 3.2} x2={290 + i * 28} y2="220" stroke="#cbd5e1" strokeOpacity=".16" />
      ))}
      {[[300, 60], [430, 100], [380, 170]].map(([x, y], i) => (
        <g key={i} stroke="#93c5fd" strokeOpacity=".5">
          <line x1={x - 6} x2={x + 6} y1={y} y2={y} /><line x1={x} x2={x} y1={y - 6} y2={y + 6} />
        </g>
      ))}
      <g fontSize="9" fill="#94a3b8" fillOpacity=".7">
        <text x="470" y="34">+24.600</text><text x="470" y="96">+18.000</text><text x="470" y="150">+12.000</text>
      </g>
      <rect width="520" height="220" fill="url(#fade)" opacity=".0" />
    </svg>
  );
}
