import { type ReactNode, useEffect, useState } from 'react'
import { ChevronDown, Gamepad2 } from 'lucide-react'
import './shared.css'

export function useViewportWidth() {
  const [width, setWidth] = useState(() => window.innerWidth)
  useEffect(() => {
    const resize = () => setWidth(window.innerWidth)
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  return width
}

export function Thumbnail({ src }: { src?: string }) {
  const [failed, setFailed] = useState<string>()
  return (
    <span className="library-thumbnail" aria-hidden="true">
      {src && failed !== src ? (
        <img
          loading="lazy"
          width={40}
          height={53}
          alt=""
          src={src}
          onError={() => setFailed(src)}
        />
      ) : (
        <Gamepad2 size={19} />
      )}
    </span>
  )
}

interface PickerProps {
  disabled?: boolean
  label: string
  icon: ReactNode
  value: string
  onChange: (value: string) => void
  children: ReactNode
}
export function Picker({
  disabled,
  label,
  icon,
  value,
  onChange,
  children
}: PickerProps) {
  return (
    <label className="library-picker">
      {icon}
      <select
        disabled={disabled}
        aria-label={label}
        title={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {children}
      </select>
      <ChevronDown aria-hidden="true" size={15} />
    </label>
  )
}
