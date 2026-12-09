/**
 * 勾玉ロゴ（陰陽・太極図）
 * 色は currentColor を使うので、親のtext色で塗りが決まる（白地前提）
 */
export function Logo({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden="true">
      <circle cx="50" cy="50" r="48" fill="currentColor" />
      <path
        d="M50 2 A48 48 0 0 0 50 98 A24 24 0 0 1 50 50 A24 24 0 0 0 50 2 Z"
        fill="#fff"
      />
      <circle cx="50" cy="26" r="7.5" fill="currentColor" />
      <circle cx="50" cy="74" r="7.5" fill="#fff" />
    </svg>
  );
}
