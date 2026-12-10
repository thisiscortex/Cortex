export function PonytailMark({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M6.5 19V5.5h5.1a4.15 4.15 0 0 1 0 8.3H6.5m0-4h5.1"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M13.9 10.2c3.8.7 5.4 3.4 4.2 6.5-.9 2.4-3.5 3.2-5.5 1.9 2.1-.2 3.2-1.5 2.8-3.1-.3-1.4-1.4-2.1-2.8-2.4"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
