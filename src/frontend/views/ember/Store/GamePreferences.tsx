import { useEffect, useRef, useState, type ReactNode } from 'react'
import { RotateCcw } from 'lucide-react'
import type { GameSummary, LaunchSettings } from 'common/types/ember'
import {
  Button,
  EmptyState,
  ErrorState,
  Skeleton
} from 'frontend/components/ember'
import { useEmber } from 'frontend/shell/useEmber'
import { formatVariables, parseVariables } from './environment'
import './GamePreferences.css'

const fields = [
  ['executable', 'Executable override', 'Default executable'],
  ['arguments', 'Launch arguments', 'No arguments'],
  ['wineVersion', 'Proton / Wine version', 'Installed version name or path'],
  ['prefix', 'Wine prefix', 'Default prefix path'],
  ['resolution', 'Resolution', '1920x1080']
] as const
const switches = [
  ['mangoHud', 'MangoHud'],
  ['gameMode', 'GameMode'],
  ['gamescope', 'Gamescope'],
  ['fullscreen', 'Fullscreen']
] as const

function Row({
  children,
  name,
  label,
  reset
}: {
  children: ReactNode
  name: string
  label: string
  reset: () => void
}) {
  return (
    <div className="emb-game-settings__row">
      <label htmlFor={'game-' + name}>{label}</label>
      {children}
      <Button
        size="sm"
        variant="ghost"
        title="Reset to default"
        aria-label={`Reset ${label} to default`}
        onMouseDown={(event) => event.preventDefault()}
        onClick={reset}
      >
        <RotateCcw size={16} aria-hidden />
      </Button>
    </div>
  )
}

function PreferencesForm({
  game,
  initial
}: {
  game: GameSummary
  initial: Partial<LaunchSettings>
}) {
  const { saveGameSettings, toast } = useEmber()
  const [values, setValues] = useState(initial)
  const [variables, setVariables] = useState(
    formatVariables(initial.environment)
  )
  const [invalid, setInvalid] = useState(false)
  const saved = useRef(initial)
  const queue = useRef(Promise.resolve())

  function update<K extends keyof LaunchSettings>(
    key: K,
    value: LaunchSettings[K]
  ) {
    setValues((previous) => ({ ...previous, [key]: value }))
  }
  // Save one patch at a time. Blurring the next field must not overwrite the previous one.
  function save<K extends keyof LaunchSettings>(
    key: K,
    value: LaunchSettings[K]
  ) {
    update(key, value)
    queue.current = queue.current.then(async () => {
      if (JSON.stringify(saved.current[key]) === JSON.stringify(value)) return
      try {
        await saveGameSettings(game, { [key]: value })
        saved.current = { ...saved.current, [key]: value }
        toast('Game settings saved.')
      } catch {
        setValues((current) =>
          current[key] === value
            ? { ...current, [key]: saved.current[key] }
            : current
        )
        if (key === 'environment')
          setVariables(formatVariables(saved.current.environment))
        toast(
          'Couldn’t save game settings. Check the value and try again.',
          true
        )
      }
    })
  }

  return (
    <section className="emb-game-settings">
      <h2>Launch settings</h2>
      {fields.map(([key, label, placeholder]) => (
        <Row key={key} name={key} label={label} reset={() => save(key, '')}>
          <input
            id={'game-' + key}
            type="text"
            maxLength={4096}
            placeholder={placeholder}
            spellCheck={false}
            autoComplete="off"
            value={values[key] ?? ''}
            onChange={(event) => update(key, event.target.value)}
            onBlur={(event) => {
              if (event.target.value !== (saved.current[key] ?? ''))
                save(key, event.target.value)
            }}
          />
        </Row>
      ))}
      <Row
        name="environment"
        label="Environment variables"
        reset={() => {
          setVariables('')
          setInvalid(false)
          save('environment', {})
        }}
      >
        <div>
          <textarea
            id="game-environment"
            rows={3}
            value={variables}
            placeholder="NAME=value"
            spellCheck={false}
            aria-invalid={invalid}
            onChange={(event) => setVariables(event.target.value)}
            onBlur={() => {
              if (variables === formatVariables(saved.current.environment)) {
                setInvalid(false)
                return
              }
              try {
                save('environment', parseVariables(variables))
                setInvalid(false)
              } catch {
                setInvalid(true)
              }
            }}
          />
          {invalid && (
            <small role="alert">Use one unique NAME=value pair per line.</small>
          )}
        </div>
      </Row>
      {switches.map(([key, label]) => (
        <Row key={key} name={key} label={label} reset={() => save(key, false)}>
          <input
            type="checkbox"
            role="switch"
            id={'game-' + key}
            checked={values[key] ?? false}
            onChange={(event) => save(key, event.target.checked)}
          />
        </Row>
      ))}
    </section>
  )
}

export function GamePreferences({ game }: { game: GameSummary }) {
  const { gameSettings, providerName, isDemo } = useEmber()
  const [result, setResult] = useState<Partial<LaunchSettings> | 'error'>()
  const [attempt, setAttempt] = useState(0)
  const selected = useRef(game)
  useEffect(() => {
    let active = true
    gameSettings(selected.current).then(
      (settings) => {
        if (active) setResult(settings)
      },
      () => {
        if (active) setResult('error')
      }
    )
    return () => {
      active = false
    }
  }, [gameSettings, attempt])
  if (!result)
    return (
      <section aria-label="Loading game settings" aria-busy="true">
        <Skeleton variant="row" />
        <Skeleton variant="row" />
      </section>
    )
  if (result === 'error')
    return (
      <ErrorState
        title="Couldn’t load game settings."
        onRetry={() => {
          setResult(undefined)
          setAttempt((n) => n + 1)
        }}
      />
    )
  if (!isDemo && !Object.keys(result).length)
    return (
      <EmptyState
        title={`Manage launch settings in ${providerName(game.provider)}.`}
      />
    )
  return <PreferencesForm game={game} initial={result} />
}
