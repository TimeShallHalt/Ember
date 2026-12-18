import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { fieldTitle, type Field } from './fields'

interface RowProps {
  field: Field
  description?: ReactNode
  children: ReactNode
  stacked?: boolean
}

export function Row({ field, description, children, stacked }: RowProps) {
  return (
    <div
      className={stacked ? 'pref-row pref-row--stack' : 'pref-row'}
      id={`pref-${field}`}
      tabIndex={-1}
      role="group"
      aria-labelledby={`pref-${field}-title`}
    >
      <div>
        <h3 id={`pref-${field}-title`}>{fieldTitle(field)}</h3>
        {description && <div className="pref-description">{description}</div>}
      </div>
      {children}
    </div>
  )
}

export function Toggle({
  field,
  checked,
  onChange,
  describedBy,
  busy,
  disabled
}: {
  field: Field
  checked: boolean
  onChange: (next: boolean) => void
  describedBy?: string
  busy?: boolean
  disabled?: boolean
}) {
  return (
    <button
      aria-label={fieldTitle(field)}
      aria-describedby={describedBy}
      className="pref-toggle"
      type="button"
      role="switch"
      aria-checked={checked}
      aria-disabled={busy || undefined}
      disabled={disabled}
      onClick={() => {
        if (!busy) onChange(!checked)
      }}
    />
  )
}

export function Select<T extends string>({
  field,
  label,
  options,
  value,
  onChange,
  disabled
}: {
  field: Field
  label?: string
  disabled?: boolean
  options: Record<T, string>
  value: T
  onChange: (next: T) => void
}) {
  return (
    <label className="pref-select">
      <select
        value={value}
        disabled={disabled}
        aria-label={label || fieldTitle(field)}
        onChange={(event) => onChange(event.currentTarget.value as T)}
      >
        {(Object.keys(options) as T[]).map((key) => (
          <option key={key} value={key}>
            {options[key]}
          </option>
        ))}
      </select>
      <ChevronDown size={16} aria-hidden="true" />
    </label>
  )
}
