import { useId } from "react";

/**
 * The pen itself (round 8, D1): one small lit object, shared by the pen at rest in its corner (src/draw/LivingPen.tsx)
 * and the living pencil cursor (src/draw/Pencil.tsx), so picking it up is the same thing moving. Drawn upright with the
 * red tip at 0,0 and the eraser end up at y -46; the caller turns it. Graphite body with a soft specular band, a
 * brushed metal ring, a pale cone and the red tip (the only colour). Two small eyes (`face`) blink and look where
 * the CSS variables --lx and --ly say (px).
 */
export function PenArt({ face = true }: { face?: boolean }) {
  const id = useId().replace(/:/g, "");
  const g = (n: string) => `url(#${id}${n})`;
  return (
    <g className="pa">
      <defs>
        <linearGradient id={`${id}b`} x1="-4.5" x2="4.5" y1="0" y2="0" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#1b1b1d" />
          <stop offset="0.2" stopColor="#47474c" />
          <stop offset="0.36" stopColor="#8b8b92" />
          <stop offset="0.5" stopColor="#505056" />
          <stop offset="0.78" stopColor="#2a2a2e" />
          <stop offset="1" stopColor="#141416" />
        </linearGradient>
        <linearGradient id={`${id}m`} x1="-4.7" x2="4.7" y1="0" y2="0" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#5d5d62" />
          <stop offset="0.32" stopColor="#f1f1f4" />
          <stop offset="0.55" stopColor="#a4a4aa" />
          <stop offset="1" stopColor="#47474b" />
        </linearGradient>
        <linearGradient id={`${id}w`} x1="-4.5" x2="4.5" y1="0" y2="0" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#9d9992" />
          <stop offset="0.34" stopColor="#f2efea" />
          <stop offset="0.6" stopColor="#d2cdc5" />
          <stop offset="1" stopColor="#8a867f" />
        </linearGradient>
        <linearGradient id={`${id}t`} x1="-1.4" x2="1.4" y1="0" y2="0" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#ff7a70" />
          <stop offset="0.45" stopColor="#ff3b30" />
          <stop offset="1" stopColor="#b8231b" />
        </linearGradient>
        <linearGradient id={`${id}e`} x1="-4.5" x2="4.5" y1="0" y2="0" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#3a3a3e" />
          <stop offset="0.35" stopColor="#87878d" />
          <stop offset="1" stopColor="#2b2b2e" />
        </linearGradient>
      </defs>
      {/* eraser, ring, body */}
      <path d="M-4.5 -41.6 L-4.5 -44 Q-4.5 -46.4 -2.1 -46.4 L2.1 -46.4 Q4.5 -46.4 4.5 -44 L4.5 -41.6 Z" fill={g("e")} />
      <rect x="-4.75" y="-42" width="9.5" height="4.8" rx="0.8" fill={g("m")} />
      <path d="M-4.6 -40.5 H4.6 M-4.6 -38.8 H4.6" stroke="rgba(0,0,0,0.28)" strokeWidth="0.45" />
      <rect x="-4.5" y="-37.3" width="9" height="25.2" fill={g("b")} />
      <path d="M-1.5 -37.2 V-12.4 M1.5 -37.2 V-12.4" stroke="rgba(0,0,0,0.22)" strokeWidth="0.35" />
      <rect className="pa-spec" x="-2.35" y="-36.6" width="1.05" height="23" rx="0.52" fill="#fff" opacity="0.3" />
      {/* the sharpened cone, its scalloped edge, the red tip with a glint */}
      <path d="M-4.5 -12.3 L4.5 -12.3 L1.4 -4.1 L-1.4 -4.1 Z" fill={g("w")} />
      <path d="M-4.5 -12.6 Q-3 -10.4 -1.5 -12.6 Q0 -10.4 1.5 -12.6 Q3 -10.4 4.5 -12.6 L4.5 -12.9 L-4.5 -12.9 Z" fill={g("b")} />
      <path d="M-1.4 -4.1 L1.4 -4.1 L0 0 Z" fill={g("t")} />
      <path d="M-0.85 -3.7 L-0.25 -3.7 L-0.2 -1.3 Z" fill="#fff" opacity="0.55" />
      {face ? (
        <g className="pa-face">
          <ellipse cx="-1.95" cy="-27" rx="1.35" ry="1.65" fill="#f5f5f6" />
          <ellipse cx="1.95" cy="-27" rx="1.35" ry="1.65" fill="#f5f5f6" />
          <g className="pa-look">
            <circle cx="-1.95" cy="-26.8" r="0.78" fill="#0d0d0e" />
            <circle cx="1.95" cy="-26.8" r="0.78" fill="#0d0d0e" />
            <circle cx="-1.7" cy="-27.15" r="0.24" fill="#fff" />
            <circle cx="2.2" cy="-27.15" r="0.24" fill="#fff" />
          </g>
        </g>
      ) : null}
    </g>
  );
}
