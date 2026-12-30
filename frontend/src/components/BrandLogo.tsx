import { useId } from "react";

const BOT_DIAMOND =
  "M30.2 33.4 Q32 32.5 33.8 33.4 L54.2 43.6 Q56 44.5 54.2 45.4 L33.8 55.6 Q32 56.5 30.2 55.6 L9.8 45.4 Q8 44.5 9.8 43.6 Z";
const MID_DIAMOND =
  "M30.2 21.4 Q32 20.5 33.8 21.4 L54.2 31.6 Q56 32.5 54.2 33.4 L33.8 43.6 Q32 44.5 30.2 43.6 L9.8 33.4 Q8 32.5 9.8 31.6 Z";
const TOP_DIAMOND =
  "M30.2 9.4 Q32 8.5 33.8 9.4 L54.2 19.6 Q56 20.5 54.2 21.4 L33.8 31.6 Q32 32.5 30.2 31.6 L9.8 21.4 Q8 20.5 9.8 19.6 Z";

export function BrandLogoMark({
  size = 36,
  className = "",
  title,
}: {
  size?: number;
  className?: string;
  title?: string;
}) {
  const uid = `baha-geo-${useId().replace(/:/g, "")}`;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      width={size}
      height={size}
      fill="none"
      className={`brand-logo shrink-0 ${className}`.trim()}
      aria-hidden={!title}
      role={title ? "img" : undefined}
      aria-label={title}
    >
      <defs>
        <radialGradient id={`${uid}-amber`} cx="38%" cy="35%" r="65%">
          <stop offset="0%" stopColor="#fef08a" />
          <stop offset="45%" stopColor="#f59e0b" />
          <stop offset="100%" stopColor="#d97706" />
        </radialGradient>
        <linearGradient id={`${uid}-bot`} x1="10" y1="34" x2="54" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0c3b5e" />
          <stop offset="100%" stopColor="#071729" />
        </linearGradient>
        <linearGradient id={`${uid}-mid`} x1="10" y1="22" x2="54" y2="43" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0369a1" />
          <stop offset="55%" stopColor="#0ea5e9" />
          <stop offset="100%" stopColor="#22d3ee" />
        </linearGradient>
        <linearGradient id={`${uid}-top`} x1="12" y1="10" x2="52" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#7dd3fc" stopOpacity={0.28} />
          <stop offset="100%" stopColor="#0284c7" stopOpacity={0.08} />
        </linearGradient>
        <linearGradient id={`${uid}-rim`} x1="10" y1="8" x2="54" y2="32" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#7dd3fc" />
          <stop offset="100%" stopColor="#0284c7" />
        </linearGradient>
        <clipPath id={`${uid}-clip`}>
          <path d={MID_DIAMOND} />
        </clipPath>
      </defs>
      <g className="brand-layer-bot">
        <path d={BOT_DIAMOND} fill={`url(#${uid}-bot)`} stroke="#0ea5e9" strokeOpacity={0.7} strokeWidth={1.5} />
        <path
          d="M22 49.5 L42 39.5"
          stroke="#38bdf8"
          strokeOpacity={0.38}
          strokeWidth={1.5}
          strokeDasharray="3 2.5"
          strokeLinecap="round"
        />
      </g>
      <g className="brand-layer-mid">
        <path d={MID_DIAMOND} fill={`url(#${uid}-mid)`} fillOpacity={0.95} />
        <g clipPath={`url(#${uid}-clip)`}>
          <path
            d="M13 36.5 C20 38 25 34.5 31 32 C37 29.5 42 32.5 51 28.5"
            stroke="#0369a1"
            strokeOpacity={0.38}
            strokeWidth={6.2}
            strokeLinecap="round"
            fill="none"
          />
          <path
            d="M13 36.5 C20 38 25 34.5 31 32 C37 29.5 42 32.5 51 28.5"
            stroke="#e0f2fe"
            strokeWidth={3.6}
            strokeLinecap="round"
            fill="none"
          />
        </g>
        <path d={MID_DIAMOND} fill="none" stroke="#bae6fd" strokeOpacity={0.85} strokeWidth={1.5} />
      </g>
      <g className="brand-layer-top">
        <path d={TOP_DIAMOND} fill={`url(#${uid}-top)`} stroke={`url(#${uid}-rim)`} strokeWidth={1.8} />
        <path
          d="M21.5 15.2 L42.5 25.8 M42.5 15.2 L21.5 25.8"
          stroke="#7dd3fc"
          strokeOpacity={0.4}
          strokeWidth={1.15}
          strokeLinecap="round"
        />
        <path
          d="M32 22.5 V31.2"
          stroke="#fbbf24"
          strokeWidth={1.4}
          strokeDasharray="2 2"
          strokeLinecap="round"
        />
        <circle className="brand-beacon-halo" cx="32" cy="18.5" r="6.4" fill="#f59e0b" fillOpacity={0.28} />
        <circle className="brand-beacon-core" cx="32" cy="18.5" r="3.4" fill={`url(#${uid}-amber)`} />
        <circle cx="31.0" cy="17.5" r="0.9" fill="#fef9c3" />
      </g>
    </svg>
  );
}

export function BrandWordmark() {
  return (
    <>
      BaHa<span className="brand-accent text-[var(--accent)]">-FloodGuard</span>
    </>
  );
}
