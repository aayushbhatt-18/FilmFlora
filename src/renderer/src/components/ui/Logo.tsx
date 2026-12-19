/** The FilmFlora mark: a flower that opens around a play button. Original artwork; the same drawing as public/icon.svg. */
export function Logo({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <defs>
        <linearGradient id="ff-logo-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#37235F" />
          <stop offset="1" stopColor="#171028" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="30" height="30" rx="8" fill="url(#ff-logo-g)" />
      <path fill="#FFB45C" d="M16 13.2C12.4 10.6 12.5 5.6 16 3.6C19.5 5.6 19.6 10.6 16 13.2Z" />
      <path fill="#FF8C6B" d="M16 13.2C12.4 10.6 12.5 5.6 16 3.6C19.5 5.6 19.6 10.6 16 13.2Z" transform="rotate(60 16 16)" />
      <path fill="#FF5C8A" d="M16 13.2C12.4 10.6 12.5 5.6 16 3.6C19.5 5.6 19.6 10.6 16 13.2Z" transform="rotate(120 16 16)" />
      <path fill="#DD5FC4" d="M16 13.2C12.4 10.6 12.5 5.6 16 3.6C19.5 5.6 19.6 10.6 16 13.2Z" transform="rotate(180 16 16)" />
      <path fill="#A765FF" d="M16 13.2C12.4 10.6 12.5 5.6 16 3.6C19.5 5.6 19.6 10.6 16 13.2Z" transform="rotate(240 16 16)" />
      <path fill="#FF9A62" d="M16 13.2C12.4 10.6 12.5 5.6 16 3.6C19.5 5.6 19.6 10.6 16 13.2Z" transform="rotate(300 16 16)" />
      <path d="M14.4 12.9v6.2l5.1-3.1z" fill="#FFF" stroke="#FFF" strokeWidth="0.9" strokeLinejoin="round" />
    </svg>
  )
}
