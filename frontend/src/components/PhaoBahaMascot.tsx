interface Props {
  className?: string;
  calm?: boolean;
  thinking?: boolean;
}

export function PhaoBahaMascot({ className = "h-10 w-10", calm = false, thinking = false }: Props) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 120 120"
      aria-hidden="true"
      className={`phao-mascot ${calm ? "phao-calm" : ""} ${thinking ? "phao-thinking" : ""} ${className}`}
    >
      <g className="phao-ripple" fill="none" stroke="#59a99e" strokeWidth="2.5" strokeLinecap="round">
        <path d="M17 89c-11 8 10 13 30 14m25 0c20-1 43-6 33-13" />
        <path d="M32 106c10 4 25 5 35 4" opacity="0.65" />
      </g>
      <g className="phao-float" stroke="#163f48" strokeLinejoin="round">
        <path d="M53 39V28q0-7 7-7t7 7v11" strokeWidth="4" fill="#ffba68" />
        <path d="M60 22v-7" strokeWidth="3.8" strokeLinecap="round" />
        <circle
          className={thinking ? "phao-beacon phao-beacon-active" : "phao-beacon"}
          cx="60"
          cy="13"
          r="4"
          fill="#ffce82"
          strokeWidth="2.3"
        />
        <path d="M35 49q1-12 14-14 11-2 22 0 13 2 14 14l3 30H32Z" fill="#f2f0d7" strokeWidth="3.5" />
        <path d="M41 43q11-6 24-5" fill="none" stroke="#ffffff" strokeWidth="3.5" strokeLinecap="round" />
        <rect x="35" y="47" width="50" height="24" rx="11" fill="#183f48" strokeWidth="1" />
        <g className="phao-eyes" stroke="none" fill="#a0f3d7">
          <rect x="44" y="52" width="7" height="10" rx="3.5" />
          <rect x="69" y="52" width="7" height="10" rx="3.5" />
        </g>
        <path d="M56 61q4 4 8 0" stroke="#a0f3d7" strokeWidth="2.4" fill="none" strokeLinecap="round" />
        <path d="M21 80q0-7 13-9 26 5 52 0 13 2 13 9l-3 8q-4 9-36 10-32-1-36-10Z" fill="#f08a53" strokeWidth="3.5" />
        <path d="m32 74 8 1 3 18-8-2Zm42 2 9-1-4 17-9 2Z" fill="#fff0cc" stroke="none" />
        <path d="M24 81q35 11 72 0" fill="none" strokeWidth="2.3" />
        <path d="M38 91q22 7 45-1" fill="none" stroke="#d76d42" strokeWidth="2" />
      </g>
    </svg>
  );
}
