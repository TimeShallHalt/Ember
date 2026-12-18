import { useId } from 'react'
import { Check } from 'lucide-react'
import type { Settings } from 'common/types/ember'

const themes = {
  dark: 'Dark',
  midnight: 'Midnight',
  contrast: 'High contrast'
} as const

type Theme = Settings['theme']

function LibraryPreview({ theme }: { theme: Theme }) {
  return (
    <svg
      className="pref-library-preview"
      viewBox="0 0 160 96"
      data-theme={theme}
      aria-hidden="true"
    >
      <rect width="160" height="96" fill="var(--bg-base)" />
      <path d="M0 0h35v96H0zM35 0h125v18H35z" fill="var(--bg-raised)" />
      <path d="M35 0v96m0-78h125" stroke="var(--border-strong)" />
      <rect
        x="7"
        y="7"
        width="21"
        height="5"
        rx="2"
        fill="var(--text-primary)"
      />
      <path
        d="M7 25h17M7 43h18M7 52h13"
        stroke="var(--text-secondary)"
        strokeWidth="2"
      />
      <path d="M0 34h2m5 0h22" stroke="var(--accent)" strokeWidth="3" />
      <rect
        x="44"
        y="6"
        width="58"
        height="6"
        rx="3"
        fill="var(--bg-overlay)"
      />
      <circle cx="149" cy="9" r="4" fill="var(--text-secondary)" />
      <path d="M44 29h32" stroke="var(--text-primary)" strokeWidth="4" />
      <path d="M139 29h12" stroke="var(--accent)" strokeWidth="4" />
      <g transform="translate(44 37)">
        <rect width="32" height="42" rx="2" fill="var(--accent-dim)" />
        <circle cx="17" cy="16" r="11" fill="var(--accent)" />
        <path
          d="M0 31 9 16l11 12 6-5 6 8v10H0z"
          fill="var(--bg-base)"
          opacity=".8"
        />
        <rect
          x="37"
          width="32"
          height="42"
          rx="2"
          fill="var(--text-secondary)"
        />
        <path d="M38 33 51 6l2 15 6-7 10 20v7H38z" fill="var(--bg-inset)" />
        <path d="m41 24 15-10-2 3 12-5-20 12 3-4z" fill="var(--text-primary)" />
        <rect x="74" width="32" height="42" rx="2" fill="var(--bg-overlay)" />
        <circle cx="94" cy="10" r="4" fill="var(--text-primary)" />
        <path
          d="M74 27 82 11l11 17 6-6 7 7v12H74z"
          fill="var(--text-tertiary)"
        />
        <path d="m74 38 15-8 7 3 10-7v15H74z" fill="var(--bg-inset)" />
        <path
          d="M0 47h22m15 0h25m12 0h18"
          stroke="var(--text-secondary)"
          strokeWidth="2"
        />
      </g>
    </svg>
  )
}

export function ThemePicker({
  value,
  onChange
}: {
  value: Theme
  onChange: (theme: Theme) => void
}) {
  const name = useId()
  return (
    <div className="pref-themes" role="radiogroup" aria-label="Theme">
      {(Object.keys(themes) as Theme[]).map((theme) => (
        <label key={theme} className="pref-theme">
          <input
            type="radio"
            name={name}
            value={theme}
            checked={theme === value}
            onChange={() => onChange(theme)}
          />
          <LibraryPreview theme={theme} />
          <span>
            {themes[theme]}
            {theme === value && <Check size={16} aria-hidden="true" />}
          </span>
        </label>
      ))}
    </div>
  )
}
