import { useCallback, useEffect, useMemo, useState } from 'react'
import { createDemo, type Scenario } from './mock/bridge'
import { EmberProvider } from './engineContext'
import { App } from './App'
import type { ViewState } from './useEmber'
import './dev.css'

const states: ViewState[] = ['ready', 'loading', 'empty', 'error', 'offline']
const scenarios: Scenario[] = ['all', 'one', 'none', 'clean', 'large']
const params = new URLSearchParams(window.location.search)

export function Preview() {
  const [scenario, setScenario] = useState(
    scenarios.find((s) => s === params.get('demo')) ?? 'all'
  )
  const [state, setState] = useState(
    states.find((s) => s === params.get('state')) ?? 'ready'
  )
  const [onboarding, setOnboarding] = useState(params.get('onboarding') === '1')
  const [open, setOpen] = useState(false)
  const recover = useCallback(() => setState('ready'), [])
  const key = [scenario, onboarding, state === 'empty'].join('/')
  const empty = state === 'empty'
  const bridge = useMemo(
    () => createDemo(scenario, onboarding, empty),
    [scenario, onboarding, empty]
  )
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F8') {
        e.preventDefault()
        setOpen((v) => !v)
      }
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return (
    <>
      <EmberProvider
        key={key}
        mode="mock"
        bridge={bridge}
        preview={state}
        onRetry={recover}
      >
        <App />
      </EmberProvider>
      {open && (
        <aside className="dev-preview" aria-label="Preview controls">
          <strong>Preview providers</strong>
          <label>
            Library
            <select
              value={scenario}
              onChange={(ev) => setScenario(ev.target.value as Scenario)}
            >
              {scenarios.map((s) => (
                <option key={s} value={s}>
                  {s === 'large'
                    ? '10,000 games'
                    : s === 'clean'
                      ? 'Empty queue'
                      : s + ' connected'}
                </option>
              ))}
            </select>
          </label>
          <label>
            Screen state
            <select
              value={state}
              onChange={(ev) => setState(ev.target.value as ViewState)}
            >
              {states.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <label>
            Onboarding
            <input
              type="checkbox"
              checked={onboarding}
              onChange={(ev) => setOnboarding(ev.target.checked)}
            />
          </label>
          <button onClick={() => location.reload()}>Reset preview</button>
          <button onClick={() => setOpen(false)}>Close · F8</button>
        </aside>
      )}
    </>
  )
}
